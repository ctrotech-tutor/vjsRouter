import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';
import {
  discoverRouteManifest,
} from '../scripts/framework/routes.mjs';
import {
  outputFor,
  resolveRoute,
  serializeRouteManifest,
} from '../scripts/framework/route-graph.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const outputDirectory = path.join(projectRoot, 'dist');

test('serialized discovered routes resolve to exactly their emitted directory-index files', async (t) => {
  const vite = await createServer({
    configFile: path.join(projectRoot, 'vite.config.ts'),
    root: projectRoot,
    appType: 'custom',
    server: { middlewareMode: true },
    logLevel: 'silent',
  });
  t.after(() => vite.close());

  const manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
  const serializedManifest = JSON.parse(serializeRouteManifest(manifest));
  assert.deepEqual(serializedManifest.notFound, {
    source: 'src/app/not-found.tsx',
    layouts: ['src/app/layout.tsx'],
  });
  await access(path.join(outputDirectory, '404.html'));
  assert.equal(resolveRoute(serializedManifest, '/unlisted/path/').kind, 'not-found');
  const emittedOutputs = new Set();

  for (const expected of manifest.staticRoutes) {
    const resolved = resolveRoute(serializedManifest, expected.pathname);
    assert.equal(resolved.kind, 'page', `${expected.pathname} should resolve from the serialized route graph`);
    assert.equal(resolved.route.source, expected.source);
    assert.equal(resolved.route.pattern, expected.pattern);
    assert.deepEqual(resolved.params, expected.params);

    const target = outputFor(outputDirectory, expected.segments);
    const relativeOutput = path.relative(outputDirectory, target).split(path.sep).join('/');
    assert.equal(relativeOutput, expected.output);
    assert.equal(emittedOutputs.has(relativeOutput), false, `${relativeOutput} must map to only one manifest entry`);
    emittedOutputs.add(relativeOutput);
    await access(target);
    const html = await readFile(target, 'utf8');
    assert.match(html, /<!doctype html>/i);
  }

  assert.equal(emittedOutputs.size, manifest.staticRoutes.length);
});
