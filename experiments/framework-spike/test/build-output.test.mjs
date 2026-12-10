import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withStagedOutput } from '../scripts/framework/build-output.mjs';
import { renderRoutes } from '../scripts/framework/render.mjs';

async function makeProject(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-output-transaction-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('failed staged builds preserve the previous output and clean temporary directories', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'index.html'), 'previous artifact');

  await assert.rejects(withStagedOutput(output, async (staging) => {
    await writeFile(path.join(staging, 'index.html'), 'partial artifact');
    throw new Error('render failed');
  }), /render failed/);

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous artifact');
  assert.deepEqual(await readdir(root), ['dist']);
});

test('metadata/render failures in a staged build retain the prior complete site', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'index.html'), 'previous complete site');

  const page = () => null;
  const vite = {
    async ssrLoadModule() { return { default: page }; },
  };
  await assert.rejects(withStagedOutput(output, async (staging) => {
    await mkdir(path.join(staging, 'assets'));
    await writeFile(path.join(staging, 'assets', 'site.css'), 'partial CSS output');
    await renderRoutes({
      vite,
      routes: [{
        source: 'src/app/new/page.tsx',
        pageModule: { default: page, metadata: { unknownField: 'invalid' } },
        params: {},
        layouts: ['src/app/layout.tsx'],
        segments: ['new'],
      }],
      stylesheets: ['/assets/site.css'],
      outputDirectory: staging,
      runtime: 'react',
    });
  }), /unsupported metadata field "unknownField"/);

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous complete site');
  assert.deepEqual(await readdir(root), ['dist']);
});

test('component render failures retain the previous complete output and identify the route', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'index.html'), 'previous complete site');

  const RootLayout = ({ children }) => children;
  const BrokenPage = () => { throw new Error('component exploded'); };
  const vite = { async ssrLoadModule() { return { default: RootLayout }; } };
  await assert.rejects(withStagedOutput(output, async (staging) => {
    await renderRoutes({
      vite,
      routes: [{
        source: 'src/app/docs/[slug]/page.tsx',
        pageModule: { default: BrokenPage },
        params: { slug: 'broken' },
        layouts: ['src/app/layout.tsx'],
        segments: ['docs', 'broken'],
        pathname: '/docs/broken/',
      }],
      stylesheets: [],
      outputDirectory: staging,
      runtime: 'react',
    });
  }), (error) => error.message.includes('src/app/docs/[slug]/page.tsx')
    && error.message.includes('/docs/broken/')
    && error.cause?.message.includes('component exploded'));

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous complete site');
  assert.deepEqual(await readdir(root), ['dist']);
});

test('successful staged builds promote the new directory contents and remove old files', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'old.txt'), 'old');

  await withStagedOutput(output, async (staging) => {
    await writeFile(path.join(staging, 'index.html'), 'new artifact');
    await mkdir(path.join(staging, 'assets'));
    await writeFile(path.join(staging, 'assets', 'site.css'), 'body { color: black; }');
  });

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'new artifact');
  assert.equal(await readFile(path.join(output, 'assets', 'site.css'), 'utf8'), 'body { color: black; }');
  await assert.rejects(lstat(path.join(output, 'old.txt')), { code: 'ENOENT' });
  assert.deepEqual(await readdir(root), ['dist']);
});

test('restores the previous output when staged-directory promotion fails', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'index.html'), 'previous site');
  let renameCalls = 0;
  const renameWithPromotionFailure = async (source, destination) => {
    renameCalls += 1;
    if (renameCalls === 2) throw new Error('injected stage promotion failure');
    return rename(source, destination);
  };

  await assert.rejects(withStagedOutput(output, async (staging) => {
    await writeFile(path.join(staging, 'index.html'), 'new site');
  }, { rename: renameWithPromotionFailure }), /Unable to promote staged build output/);

  assert.equal(renameCalls, 3, 'the transaction attempts to restore the old directory after promotion fails');
  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous site');
  assert.deepEqual(await readdir(root), ['dist']);
});

test('preserves the backup path and reports both errors when restoration also fails', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output);
  await writeFile(path.join(output, 'index.html'), 'previous site');
  let renameCalls = 0;
  const failPromotionAndRestore = async (source, destination) => {
    renameCalls += 1;
    if (renameCalls > 1) throw new Error(`injected rename failure ${renameCalls}`);
    return rename(source, destination);
  };

  let failure;
  try {
    await withStagedOutput(output, async (staging) => {
      await writeFile(path.join(staging, 'index.html'), 'new site');
    }, { rename: failPromotionAndRestore });
  } catch (error) {
    failure = error;
  }

  assert.ok(failure instanceof AggregateError);
  assert.match(failure.message, /cleanup was incomplete/);
  assert.match(failure.errors[0].message, /recover from .*\.previous/);
  assert.match(failure.errors[1].message, /Previous build is preserved at .*\.previous/);
  const remaining = await readdir(root);
  assert.equal(remaining.length, 1);
  assert.match(remaining[0], /\.previous$/);
  assert.deepEqual(await readdir(path.join(root, remaining[0])), ['index.html']);
});

test('serializes competing builds with an output lock', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  let started;
  const firstBuildStarted = new Promise((resolve) => { started = resolve; });
  let release;
  const buildBarrier = new Promise((resolve) => { release = resolve; });
  const firstBuild = withStagedOutput(output, async (staging) => {
    started();
    await buildBarrier;
    await writeFile(path.join(staging, 'index.html'), 'first build');
  });
  await firstBuildStarted;
  await assert.rejects(
    withStagedOutput(output, async () => {}),
    /Another build owns the output lock/,
  );
  release();
  await firstBuild;
  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'first build');
  assert.deepEqual(await readdir(root), ['dist']);
});

test('refuses a symlink destination and leaves its target untouched', async (t) => {
  const root = await makeProject(t);
  const target = path.join(root, 'target');
  const output = path.join(root, 'dist');
  await mkdir(target);
  await writeFile(path.join(target, 'important.txt'), 'keep');
  await symlink(target, output, 'dir');

  await assert.rejects(withStagedOutput(output, async () => {}), /Refusing to replace symlinked build output/);
  assert.equal(await readFile(path.join(target, 'important.txt'), 'utf8'), 'keep');
  assert.deepEqual((await readdir(root)).sort(), ['dist', 'target']);
});
