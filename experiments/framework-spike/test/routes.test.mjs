import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverRouteManifest } from '../scripts/framework/routes.mjs';
import { serializeRouteManifest } from '../scripts/framework/route-graph.mjs';

async function createApp(t, files) {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-route-scan-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const appDirectory = path.join(projectRoot, 'src', 'app');
  for (const file of new Set([...files, 'not-found.tsx'])) {
    const target = path.join(appDirectory, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, '');
  }
  return { projectRoot, appDirectory };
}

function mockVite(modules) {
  return {
    async ssrLoadModule(moduleId) {
      if (moduleId === '/src/app/not-found.tsx' && !Object.hasOwn(modules, moduleId)) return { default: page };
      if (!Object.hasOwn(modules, moduleId)) throw new Error(`Unexpected module request: ${moduleId}`);
      return modules[moduleId];
    },
  };
}

const page = () => null;

test('filesystem discovery feeds a deterministic route graph and carries raw layout ancestry into each static path', async (t) => {
  const { projectRoot, appDirectory } = await createApp(t, [
    'layout.tsx',
    'page.tsx',
    'docs/layout.tsx',
    'docs/[slug]/layout.tsx',
    'docs/[slug]/page.tsx',
    'docs/[...parts]/page.tsx',
  ]);
  const vite = mockVite({
    '/src/app/page.tsx': { default: page },
    '/src/app/docs/[slug]/page.tsx': {
      default: page,
      generateStaticParams: () => [{ slug: 'one' }],
    },
    '/src/app/docs/[...parts]/page.tsx': {
      default: page,
      generateStaticParams: () => [{ parts: ['guide', 'deep'] }],
    },
  });
  const manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
  const repeated = await discoverRouteManifest(vite, appDirectory, projectRoot);
  assert.equal(serializeRouteManifest(manifest), serializeRouteManifest(repeated));

  assert.deepEqual(manifest.routes.map(({ pattern }) => pattern), ['/', '/docs/[slug]/', '/docs/[...parts]/']);
  assert.deepEqual(manifest.staticRoutes.map(({ pathname }) => pathname), ['/', '/docs/guide/deep/', '/docs/one/']);
  assert.equal(manifest.notFound.source, 'src/app/not-found.tsx');
  const catchAll = manifest.staticRoutes.find(({ pattern }) => pattern === '/docs/[...parts]/');
  const parameter = manifest.staticRoutes.find(({ pattern }) => pattern === '/docs/[slug]/');
  assert.deepEqual(catchAll.params, { parts: ['guide', 'deep'] });
  assert.deepEqual(catchAll.layouts, ['src/app/layout.tsx', 'src/app/docs/layout.tsx']);
  assert.deepEqual(parameter.layouts, ['src/app/layout.tsx', 'src/app/docs/layout.tsx', 'src/app/docs/[slug]/layout.tsx']);
});

test('loads page modules and runs generators in deterministic route-precedence order', async (t) => {
  const { projectRoot, appDirectory } = await createApp(t, [
    'layout.tsx',
    'page.tsx',
    '[slug]/page.tsx',
    'docs/page.tsx',
  ]);
  const events = [];
  const vite = {
    async ssrLoadModule(moduleId) {
      events.push(`load:${moduleId}`);
      if (moduleId === '/src/app/[slug]/page.tsx') {
        return {
          default: page,
          generateStaticParams() {
            events.push('generate:[slug]');
            return [{ slug: 'entry' }];
          },
        };
      }
      return { default: page };
    },
  };

  const manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
  assert.deepEqual(manifest.routes.map(({ pattern }) => pattern), ['/', '/docs/', '/[slug]/']);
  assert.deepEqual(events, [
    'load:/src/app/page.tsx',
    'load:/src/app/docs/page.tsx',
    'load:/src/app/[slug]/page.tsx',
    'load:/src/app/not-found.tsx',
    'generate:[slug]',
  ]);
});

test('ambiguous filesystem patterns fail before any page module is evaluated', async (t) => {
  const { projectRoot, appDirectory } = await createApp(t, [
    'layout.tsx',
    'page.tsx',
    '[name]/page.tsx',
    '[slug]/page.tsx',
  ]);
  let generatorCalls = 0;
  const loadedModules = [];
  const vite = {
    async ssrLoadModule(moduleId) {
      loadedModules.push(moduleId);
      return modules[moduleId];
    },
  };
  const modules = {
    '/src/app/page.tsx': { default: page },
    '/src/app/[name]/page.tsx': {
      default: page,
      generateStaticParams() { generatorCalls += 1; return [{ name: 'one' }]; },
    },
    '/src/app/[slug]/page.tsx': {
      default: page,
      generateStaticParams() { generatorCalls += 1; return [{ slug: 'two' }]; },
    },
  };

  await assert.rejects(discoverRouteManifest(vite, appDirectory, projectRoot), /Ambiguous route patterns/);
  assert.deepEqual(loadedModules, []);
  assert.equal(generatorCalls, 0);
});

test('filesystem scanner rejects non-terminal catch-all directories and missing parameter generators', async (t) => {
  const nonTerminal = await createApp(t, ['layout.tsx', 'page.tsx', 'docs/[...parts]/child/page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: page } }), nonTerminal.appDirectory, nonTerminal.projectRoot),
    /catch-all route segment must be last/,
  );

  const missingGenerator = await createApp(t, ['layout.tsx', 'page.tsx', 'docs/[slug]/page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({
      '/src/app/page.tsx': { default: page },
      '/src/app/docs/[slug]/page.tsx': { default: page },
    }), missingGenerator.appDirectory, missingGenerator.projectRoot),
    /must export generateStaticParams\(\)/,
  );
});

test('requires a root layout and valid page and static-generator exports', async (t) => {
  const noRootLayout = await createApp(t, ['page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: page } }), noRootLayout.appDirectory, noRootLayout.projectRoot),
    /Every route must inherit the app root layout/,
  );

  const invalidPage = await createApp(t, ['layout.tsx', 'page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: {} } }), invalidPage.appDirectory, invalidPage.projectRoot),
    /page.tsx must have a default component export/,
  );

  const exoticPages = await createApp(t, ['layout.tsx', 'page.tsx', 'docs/page.tsx']);
  const exoticManifest = await discoverRouteManifest(mockVite({
    '/src/app/page.tsx': { default: { $$typeof: Symbol.for('react.memo'), type: page } },
    '/src/app/docs/page.tsx': { default: { $$typeof: Symbol.for('react.forward_ref'), render: page } },
  }), exoticPages.appDirectory, exoticPages.projectRoot);
  assert.equal(exoticManifest.routes.length, 2, 'memo and forwardRef components are valid page exports');

  const invalidGenerator = await createApp(t, ['layout.tsx', 'page.tsx', '[slug]/page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({
      '/src/app/page.tsx': { default: page },
      '/src/app/[slug]/page.tsx': { default: page, generateStaticParams: [] },
    }), invalidGenerator.appDirectory, invalidGenerator.projectRoot),
    /generateStaticParams must be a function/,
  );
});

test('rejects app roots outside the project and symlinked app directories before traversal', async (t) => {
  const { projectRoot, appDirectory } = await createApp(t, ['layout.tsx', 'page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({}), path.join(projectRoot, '..', 'outside-app'), projectRoot),
    /appDirectory must be a child directory of projectRoot/,
  );

  const linkedApp = path.join(projectRoot, 'linked-app');
  await symlink(appDirectory, linkedApp, 'dir');
  await assert.rejects(
    discoverRouteManifest(mockVite({}), linkedApp, projectRoot),
    /Symlinks are not allowed in app source: linked-app/,
  );
});

test('requires app-level not-found and rejects nested or invalid not-found modules', async (t) => {
  const missing = await createApp(t, ['layout.tsx', 'page.tsx']);
  await rm(path.join(missing.appDirectory, 'not-found.tsx'));
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: page } }), missing.appDirectory, missing.projectRoot),
    /must contain src\/app\/not-found\.tsx/,
  );

  const nested = await createApp(t, ['layout.tsx', 'page.tsx', 'docs/not-found.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: page } }), nested.appDirectory, nested.projectRoot),
    /not-found\.tsx is supported only at the app root/,
  );

  const invalidExport = await createApp(t, ['layout.tsx', 'page.tsx']);
  await assert.rejects(
    discoverRouteManifest(mockVite({ '/src/app/page.tsx': { default: page }, '/src/app/not-found.tsx': { default: {} } }), invalidExport.appDirectory, invalidExport.projectRoot),
    /not-found\.tsx must have a default component export/,
  );

  const invalidSpecialBeforeGeneration = await createApp(t, ['layout.tsx', 'page.tsx', '[slug]/page.tsx']);
  let generatorCalls = 0;
  await assert.rejects(
    discoverRouteManifest(mockVite({
      '/src/app/page.tsx': { default: page },
      '/src/app/[slug]/page.tsx': {
        default: page,
        generateStaticParams() { generatorCalls += 1; return [{ slug: 'one' }]; },
      },
      '/src/app/not-found.tsx': { default: {} },
    }), invalidSpecialBeforeGeneration.appDirectory, invalidSpecialBeforeGeneration.projectRoot),
    /not-found\.tsx must have a default component export/,
  );
  assert.equal(generatorCalls, 0, 'all module contracts are validated before static data generation begins');
});

test('wraps static parameter generator failures with their route source and original cause', async (t) => {
  const { projectRoot, appDirectory } = await createApp(t, ['layout.tsx', 'page.tsx', 'docs/[slug]/page.tsx']);
  const cause = new Error('source data unavailable');
  await assert.rejects(
    discoverRouteManifest(mockVite({
      '/src/app/page.tsx': { default: page },
      '/src/app/docs/[slug]/page.tsx': {
        default: page,
        generateStaticParams() { throw cause; },
      },
    }), appDirectory, projectRoot),
    (error) => error.message.includes('src/app/docs/[slug]/page.tsx') && error.cause === cause,
  );
});
