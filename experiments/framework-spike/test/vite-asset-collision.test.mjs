import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from 'vite';
import { assertNoPublicAssetCollisions } from '../scripts/framework/assets.mjs';

const importedSvg = '<svg xmlns="http://www.w3.org/2000/svg"><text>bundled-import</text></svg>';
const publicCollision = '<svg xmlns="http://www.w3.org/2000/svg"><text>public-collision</text></svg>';

function viteConfig(root, publicDirectory, outputDirectory, sourceDirectory) {
  return {
    configFile: false,
    root,
    publicDir: publicDirectory,
    logLevel: 'silent',
    build: {
      outDir: outputDirectory,
      manifest: true,
      assetsInlineLimit: 0,
      sourcemap: false,
      rollupOptions: { input: path.join(sourceDirectory, 'site.css') },
    },
  };
}

test('rejects Vite outputs that would overwrite colliding public assets', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-vite-asset-collision-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const publicDirectory = path.join(root, 'public');
  const sourceDirectory = path.join(root, 'src');
  const outputDirectory = path.join(root, 'dist');
  await mkdir(publicDirectory);
  await mkdir(sourceDirectory);
  await writeFile(path.join(sourceDirectory, 'mark.svg'), importedSvg);
  await writeFile(path.join(sourceDirectory, 'site.css'), 'body { background-image: url("./mark.svg"); }');

  await build(viteConfig(root, publicDirectory, outputDirectory, sourceDirectory));
  const firstManifest = JSON.parse(await readFile(path.join(outputDirectory, '.vite', 'manifest.json'), 'utf8'));
  const emittedSvg = Object.values(firstManifest).find((entry) => entry.src === 'src/mark.svg')?.file;
  assert.ok(emittedSvg, 'the first build manifest identifies the content-hashed imported SVG');

  const publicFile = path.join(publicDirectory, ...emittedSvg.split('/'));
  await mkdir(path.dirname(publicFile), { recursive: true });
  await writeFile(publicFile, publicCollision);
  const publicManifest = path.join(publicDirectory, '.vite', 'manifest.json');
  await mkdir(path.dirname(publicManifest), { recursive: true });
  await writeFile(publicManifest, '{"public":"file"}');

  await build(viteConfig(root, publicDirectory, outputDirectory, sourceDirectory));
  await assert.rejects(assertNoPublicAssetCollisions(publicDirectory, outputDirectory), (error) => {
    assert.match(error.message, /Public assets collide with Vite build outputs/);
    assert.match(error.message, new RegExp(emittedSvg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(error.message, /\.vite\/manifest\.json/);
    assert.match(error.message, /Vite build manifest/);
    assert.match(error.message, /src\/mark\.svg/, 'the imported asset source is named in the diagnostic');
    return true;
  });

  assert.equal(await readFile(publicFile, 'utf8'), publicCollision, 'the authored public source remains unchanged');
});
