import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function hashOutput(directory, prefix = '') {
  const hashes = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) Object.assign(hashes, await hashOutput(target, relative));
    else hashes[relative] = createHash('sha256').update(await readFile(target)).digest('hex');
  }
  return hashes;
}

async function buildProfile(profile) {
  const result = spawnSync(process.execPath, ['scripts/build.mjs', '--css-framework', profile], {
    cwd: projectRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, `the ${profile} profile should build:\n${result.stdout}\n${result.stderr}`);
  const output = path.join(projectRoot, `dist-${profile}`);
  const html = await readFile(path.join(output, 'index.html'), 'utf8');
  const assetNames = await readdir(path.join(output, 'assets'));
  const cssFiles = assetNames.filter((name) => name.endsWith('.css'));
  const css = (await Promise.all(cssFiles.map((name) => readFile(path.join(output, 'assets', name), 'utf8')))).join('\n');
  const cssBytes = (await Promise.all(cssFiles.map(async (name) => (await stat(path.join(output, 'assets', name))).size)))
    .reduce((total, size) => total + size, 0);
  return { output, html, assetNames, css, cssBytes, hashes: await hashOutput(output) };
}

test('Tailwind and Bootstrap compile as local Vite CSS profiles without changing the default', async () => {
  const [tailwind, bootstrap, bootstrapCdn] = await Promise.all([
    buildProfile('tailwind'),
    buildProfile('bootstrap'),
    buildProfile('bootstrap-cdn'),
  ]);

  for (const [profile, output] of [['Tailwind', tailwind], ['Bootstrap', bootstrap]]) {
    const stylesheetLinks = [...output.html.matchAll(/<link rel="stylesheet" href="([^"]+)"\s*\/?\>/g)];
    assert.equal(stylesheetLinks.length, 4, `${profile}: initial Home HTML includes global, page-module, and both island-type stylesheets`);
    assert.ok(stylesheetLinks.every(([, href]) => href.startsWith('/assets/') && href.endsWith('.css')), `${profile}: styles are emitted as local, hashed assets`);
    assert.match(output.html, /<script type="module" src="\/assets\/entry-[\w-]+\.js"/, `${profile}: only the route with an island gets an external browser entry`);
    assert.ok(output.assetNames.some((name) => name.endsWith('.css')), `${profile}: Vite emits CSS assets`);
    assert.ok(output.assetNames.some((name) => /^entry-[\w-]+\.js$/.test(name)), `${profile}: the island runtime is a content-hashed bundle`);
    assert.ok(!output.assetNames.some((name) => /\.module\.css\.js$/.test(name)), `${profile}: CSS imports do not leave JavaScript shims`);
    assert.match(output.css, /\.p-3/si, `${profile}: framework utility classes are included from TSX source`);
    assert.match(output.css, /\.text-center/si, `${profile}: the framework utility selectors are compiled`);
  }

  assert.match(tailwind.css, /--spacing:/, 'Tailwind emits its generated theme variables');
  assert.match(bootstrap.css, /--bs-/, 'Bootstrap emits its component and theme variables');
  assert.ok(bootstrap.css.indexOf('@layer vendor') < bootstrap.css.indexOf('@layer reset'), 'Bootstrap is assigned a lower-priority vendor layer than application CSS');
  assert.match(bootstrap.css, /--bs-body-font-family:/, 'Bootstrap body typography uses the app font stack so the local font is actually requested');
  assert.ok(bootstrap.cssBytes > tailwind.cssBytes * 8, 'the full Bootstrap stylesheet is substantially larger than this scanned Tailwind fixture');

  const bootstrapCss = await readFile(path.join(projectRoot, 'node_modules/bootstrap/dist/css/bootstrap.min.css'));
  const expectedIntegrity = `sha384-${createHash('sha384').update(bootstrapCss).digest('base64')}`;
  const cdnLinks = [...bootstrapCdn.html.matchAll(/<link rel="stylesheet"[^>]*>/g)].map(([link]) => link);
  assert.equal(cdnLinks.length, 5, 'the CDN profile adds one external stylesheet alongside local global, route, and both island-type stylesheets');
  assert.match(cdnLinks[0], /href="https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap@5\.3\.9\/dist\/css\/bootstrap\.min\.css"/);
  assert.match(cdnLinks[1], /href="\/assets\/site-[\w-]+\.css"/, 'the CDN framework link precedes local global overrides');
  assert.match(cdnLinks[2], /href="\/assets\/home-[\w-]+\.css"/, 'route-scoped CSS follows global overrides');
  assert.match(cdnLinks[3], /href="\/assets\/counter-[\w-]+\.css"/, 'counter styles are linked before the module executes');
  assert.match(cdnLinks[4], /href="\/assets\/status-[\w-]+\.css"/, 'second island styles are linked before the module executes');
  assert.ok(cdnLinks[0].includes(`integrity="${expectedIntegrity}"`), 'CDN CSS is pinned with SRI matching the locked Bootstrap package');
  assert.match(cdnLinks[0], /crossorigin="anonymous"/i, 'SRI stylesheet requests use anonymous CORS mode');
  assert.match(cdnLinks[0], /referrerpolicy="no-referrer"/i, 'external stylesheets do not receive page referrers');
  assert.match(bootstrapCdn.html, /<script type="module" src="\/assets\/entry-[\w-]+\.js"/, 'the CDN profile keeps only the local, opt-in island runtime');
  assert.doesNotMatch(bootstrapCdn.html, /<script[^>]+src="https:\/\//i, 'the CDN profile does not load framework JavaScript from its stylesheet provider');
  assert.doesNotMatch(bootstrapCdn.css, /--bs-/, 'the CDN stylesheet stays external instead of being bundled a second time');

  const [tailwindRepeat, bootstrapRepeat, bootstrapCdnRepeat] = await Promise.all([
    buildProfile('tailwind'),
    buildProfile('bootstrap'),
    buildProfile('bootstrap-cdn'),
  ]);
  assert.deepEqual(tailwindRepeat.hashes, tailwind.hashes, 'Tailwind profile output is deterministic across repeated builds');
  assert.deepEqual(bootstrapRepeat.hashes, bootstrap.hashes, 'Bootstrap profile output is deterministic across repeated builds');
  assert.deepEqual(bootstrapCdnRepeat.hashes, bootstrapCdn.hashes, 'Bootstrap CDN HTML/SRI output is deterministic across repeated builds');
});
