import assert from 'node:assert/strict';
import test from 'node:test';
import { assertBrowserBundle } from '../scripts/framework/client-assets.mjs';

const projectRoot = '/workspace/project';
const buildWithModules = (...moduleIds) => ({
  output: [{
    type: 'chunk',
    fileName: 'assets/client.js',
    modules: Object.fromEntries(moduleIds.map((id) => [id, {}])),
  }],
});

test('browser graph accepts client/runtime dependencies and CSS assets', () => {
  assert.doesNotThrow(() => assertBrowserBundle(buildWithModules(
    `${projectRoot}/src/client/entry.tsx`,
    `${projectRoot}/src/client/counter.tsx`,
    `${projectRoot}/src/app/home.module.css`,
    `${projectRoot}/node_modules/react/index.js`,
  ), projectRoot));
});

test('browser graph rejects Node builtins and app/build/test source modules', () => {
  for (const moduleId of [
    'node:fs',
    `${projectRoot}/src/app/page.tsx`,
    `${projectRoot}/scripts/build.mjs`,
    `${projectRoot}/test/build.test.mjs`,
  ]) {
    assert.throws(
      () => assertBrowserBundle(buildWithModules(`${projectRoot}/src/client/entry.tsx`, moduleId), projectRoot),
      /contains (?:Node\.js builtin|server\/build-only module)/,
      `browser output should reject ${moduleId}`,
    );
  }
});
