import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { closeStaticServer, createStaticServer } from '../scripts/framework/static-server.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'dist');

test('static preview server serves directory indexes, safe methods, and 404.html fallback', async (t) => {
  const { server, origin } = await createStaticServer(outputDirectory);
  t.after(() => closeStaticServer(server));

  const route = await fetch(`${origin}/docs/layouts/`);
  assert.equal(route.status, 200);
  assert.match(await route.text(), /Generated route: \/docs\/layouts\//);

  const missing = await fetch(`${origin}/not-a-generated-route/`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /This page is not here\./);

  const artifact = await fetch(`${origin}/404.html`);
  assert.equal(artifact.status, 200, 'the artifact is itself an ordinary file in the static output');
  assert.match(await artifact.text(), /<title>Not found/);

  const head = await fetch(`${origin}/docs/layouts/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const unsupportedMethod = await fetch(`${origin}/docs/layouts/`, { method: 'POST' });
  assert.equal(unsupportedMethod.status, 405);
  assert.equal(unsupportedMethod.headers.get('allow'), 'GET, HEAD');

  const traversal = await fetch(`${origin}/docs%2f..%2fsecret`);
  assert.equal(traversal.status, 400);
  const malformedEscape = await fetch(`${origin}/docs/%`);
  assert.equal(malformedEscape.status, 400);
});

test('static preview server refuses symlinks that escape the output root', async (t) => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'vjs-static-preview-'));
  const output = path.join(temporaryRoot, 'output');
  const outside = path.join(temporaryRoot, 'outside');
  await mkdir(output);
  await writeFile(path.join(output, '404.html'), '<h1>Missing</h1>');
  await writeFile(outside, 'private sentinel');
  await symlink(outside, path.join(output, 'leak.txt'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));

  const { server, origin } = await createStaticServer(output);
  t.after(() => closeStaticServer(server));
  const response = await fetch(`${origin}/leak.txt`);
  assert.equal(response.status, 404);
  const body = await response.text();
  assert.match(body, /Missing/);
  assert.doesNotMatch(body, /private sentinel/);
});
