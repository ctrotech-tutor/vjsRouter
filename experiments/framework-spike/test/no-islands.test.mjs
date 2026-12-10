import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'dist-no-islands');

async function allFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...await allFiles(path.join(directory, entry.name), relative));
    else files.push(relative);
  }
  return files;
}

test('a true no-island static build emits no browser JavaScript or client entry', async () => {
  const files = await allFiles(outputDirectory);
  const html = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
  const notFound = await readFile(path.join(outputDirectory, '404.html'), 'utf8');
  const manifest = JSON.parse(await readFile(path.join(outputDirectory, '.vite', 'manifest.json'), 'utf8'));

  assert.match(html, /No client JavaScript/);
  assert.match(notFound, /Not found/);
  assert.match(html, /<link rel="stylesheet" href="\/assets\/site-[\w-]+\.css"/);
  assert.match(html, /<link rel="stylesheet" href="\/assets\/home-[\w-]+\.css"/);
  assert.match(html, /class="_[\w-]+"/, 'a server-rendered CSS Module remains styled without leaking a JS mapping shim');
  assert.doesNotMatch(html, /<script\b|data-vjs-island=/i, 'a page without islands does not receive an empty bootstrap script');
  assert.doesNotMatch(notFound, /<script\b|data-vjs-island=/i, 'the static 404 remains script-free');
  assert.deepEqual(files.filter((file) => file.endsWith('.js')), [], 'CSS-only compilation leaves no JavaScript chunks or module shims behind');
  assert.ok(!Object.values(manifest).some((entry) => entry.src === 'src/client/entry.tsx'), 'the CSS asset manifest has no client entry');
  const moduleManifest = Object.values(manifest).find((entry) => entry.src === 'test/fixtures/no-islands/src/app/home.module.css');
  assert.equal(moduleManifest?.file, undefined, 'the CSS Module mapping shim is removed from the no-island manifest');
  assert.ok(moduleManifest?.css?.some((file) => file.endsWith('.css')), 'the CSS Module stylesheet itself remains in the manifest');
  assert.ok(files.some((file) => /^assets\/site-[\w-]+\.css$/.test(file)), 'the no-island output still contains its hashed stylesheet');
});
