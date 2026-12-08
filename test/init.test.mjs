import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const cliEntry = fileURLToPath(new URL('../lib/cli.js', import.meta.url));
const packageManifest = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));

function runCli(cwd, args) {
  return spawnSync(process.execPath, [cliEntry, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
}

async function temporaryDirectory(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-init-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('init scaffolds a branded generic starter, installs no files outside the target, and check/build accept it', async (t) => {
  const parent = await temporaryDirectory(t);
  const target = path.join(parent, 'Studio & Sketchbook');
  const initialized = runCli(parent, ['init', 'Studio & Sketchbook', '--no-install']);
  assert.ifError(initialized.error);
  assert.equal(initialized.status, 0, initialized.stderr);
  assert.match(initialized.stdout, /Skipped dependency installation/);
  assert.match(initialized.stdout, /npm run dev/);

  const generated = [
    '.gitignore',
    'README.md',
    'package.json',
    'public/assets/logo.svg',
    'public/assets/site.css',
    'src/pages/404.html',
    'src/pages/_layout.html',
    'src/pages/about/index.html',
    'src/pages/index.html',
  ];
  for (const relativeFile of generated) {
    await readFile(path.join(target, relativeFile), 'utf8');
  }
  const generatedEntries = await readdir(target);
  assert.deepEqual(generatedEntries.sort(), ['.gitignore', 'README.md', 'package.json', 'public', 'src']);

  const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'studio-sketchbook');
  assert.equal(manifest.private, true);
  assert.equal(manifest.devDependencies.vjsrouter, `^${packageManifest.version}`);
  assert.deepEqual(manifest.scripts, {
    check: 'vjsrouter check',
    dev: 'vjsrouter dev',
    build: 'vjsrouter build',
  });

  const homeSource = await readFile(path.join(target, 'src/pages/index.html'), 'utf8');
  assert.match(homeSource, /Studio &amp; Sketchbook/);
  assert.match(homeSource, /ordinary HTML/);
  assert.doesNotMatch(homeSource, /portfolio/i);
  const readme = await readFile(path.join(target, 'README.md'), 'utf8');
  assert.match(readme, /Studio & Sketchbook/);
  const logo = await readFile(path.join(target, 'public/assets/logo.svg'), 'utf8');
  assert.match(logo, /Studio &amp; Sketchbook route mark/);

  const checked = runCli(target, ['check']);
  assert.ifError(checked.error);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Checked 2 routes and 2 public files/);

  const built = runCli(target, ['build']);
  assert.ifError(built.error);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /Built 2 routes and 2 public files/);
  assert.match(await readFile(path.join(target, 'dist/index.html'), 'utf8'), /A little space to make your own/);
  assert.match(await readFile(path.join(target, 'dist/about/index.html'), 'utf8'), /A second route/);
  assert.match(await readFile(path.join(target, 'dist/404.html'), 'utf8'), /This route hasn’t been made yet/);
  assert.match(await readFile(path.join(target, 'dist/assets/site.css'), 'utf8'), /--ink:/);
  assert.match(await readFile(path.join(target, 'dist/assets/logo.svg'), 'utf8'), /Studio &amp; Sketchbook route mark/);
});

test('init accepts an empty current directory that already has Git metadata', async (t) => {
  const target = await temporaryDirectory(t);
  await mkdir(path.join(target, '.git'));
  const initialized = runCli(target, ['init', '.', '--no-install']);
  assert.ifError(initialized.error);
  assert.equal(initialized.status, 0, initialized.stderr);
  assert.deepEqual((await readdir(target)).sort(), ['.git', '.gitignore', 'README.md', 'package.json', 'public', 'src']);
  assert.deepEqual(await readdir(path.join(target, '.git')), []);
});

test('init refuses non-empty targets and leaves existing files untouched', async (t) => {
  const parent = await temporaryDirectory(t);
  const target = path.join(parent, 'existing-site');
  await mkdir(target);
  await writeFile(path.join(target, 'keep.txt'), 'do not overwrite');

  const initialized = runCli(parent, ['init', 'existing-site', '--no-install']);
  assert.ifError(initialized.error);
  assert.equal(initialized.status, 1);
  assert.equal(initialized.stdout, '');
  assert.match(initialized.stderr, /not empty/);
  assert.equal(await readFile(path.join(target, 'keep.txt'), 'utf8'), 'do not overwrite');
  await assert.rejects(readFile(path.join(target, 'package.json'), 'utf8'), { code: 'ENOENT' });
});

test('init help and invalid options give actionable usage without creating files', async (t) => {
  const target = await temporaryDirectory(t);
  const help = runCli(target, ['init', '--help']);
  assert.ifError(help.error);
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage: vjsrouter init \[directory\]/);
  assert.match(help.stdout, /--no-install/);
  assert.equal((await readdir(target)).length, 0);

  const invalid = runCli(target, ['init', '--template', 'portfolio']);
  assert.ifError(invalid.error);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Unknown init option: --template/);
  assert.equal((await readdir(target)).length, 0);
});
