import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSite, checkSite } from '../lib/build/build.js';

const guidePath = new URL('../docs/getting-started.md', import.meta.url);
const requiredExamples = [
  'src/pages/_layout.html',
  'src/pages/index.html',
  'src/pages/about/index.html',
  'src/pages/404.html',
  'public/assets/site.css',
  'vjsrouter.config.json',
];

function readFileExamples(markdown) {
  const examples = new Map();
  const blockPattern = /^### `([^`]+)`\r?\n(?:(?!^### ).*\r?\n)*?^```(?:html|css|json)\r?\n([\s\S]*?)^```/gm;
  for (const match of markdown.matchAll(blockPattern)) {
    examples.set(match[1], match[2]);
  }
  return examples;
}

test('getting-started file examples validate, build, and work with an optional base path', async (t) => {
  const markdown = await readFile(guidePath, 'utf8');
  const examples = readFileExamples(markdown);
  for (const file of requiredExamples) {
    assert.ok(examples.has(file), `The guide must provide a runnable example for ${file}.`);
  }

  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-getting-started-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));

  for (const [file, contents] of examples) {
    if (file === 'vjsrouter.config.json') continue;
    const destination = path.join(projectRoot, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, contents);
  }
  await mkdir(path.join(projectRoot, 'public'), { recursive: true });

  const rootManifest = await checkSite(projectRoot);
  assert.equal(rootManifest.basePath, '/');
  assert.deepEqual(rootManifest.routes.map(({ pathname }) => pathname), ['/', '/about/']);
  const rootBuild = await buildSite(projectRoot);
  const rootHome = await readFile(path.join(rootBuild.outputDirectory, 'index.html'), 'utf8');
  assert.match(rootHome, /<title>Home \| Field Notes<\/title>/);
  assert.match(rootHome, /href="\/assets\/site\.css"/);
  assert.match(rootHome, /href="\/about\/"/);
  assert.match(await readFile(path.join(rootBuild.outputDirectory, 'about', 'index.html'), 'utf8'), /About this site/);
  assert.match(await readFile(path.join(rootBuild.outputDirectory, '404.html'), 'utf8'), /We couldn’t find that page/);
  assert.match(await readFile(path.join(rootBuild.outputDirectory, 'assets', 'site.css'), 'utf8'), /max-width: 52rem/);

  await writeFile(
    path.join(projectRoot, 'vjsrouter.config.json'),
    examples.get('vjsrouter.config.json'),
  );
  const prefixedManifest = await checkSite(projectRoot);
  assert.equal(prefixedManifest.basePath, '/manual/');
  assert.deepEqual(prefixedManifest.routes.map(({ pathname }) => pathname), ['/manual/', '/manual/about/']);
  const prefixedBuild = await buildSite(projectRoot);
  const prefixedHome = await readFile(path.join(prefixedBuild.outputDirectory, 'index.html'), 'utf8');
  assert.match(prefixedHome, /href="\/manual\/assets\/site\.css"/);
  assert.match(prefixedHome, /href="\/manual\/about\/"/);
});
