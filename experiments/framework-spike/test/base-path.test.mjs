import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeBasePath } from '../scripts/framework/base-path.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('base-path parser canonicalizes portable prefixes and rejects unsafe URL/filesystem paths', () => {
  assert.deepEqual(normalizeBasePath('/'), { basePath: '', baseUrl: '/', segments: [] });
  assert.deepEqual(normalizeBasePath(''), { basePath: '', baseUrl: '/', segments: [] });
  assert.deepEqual(normalizeBasePath('/preview/'), { basePath: '/preview', baseUrl: '/preview/', segments: ['preview'] });
  assert.deepEqual(normalizeBasePath('/team/docs'), { basePath: '/team/docs', baseUrl: '/team/docs/', segments: ['team', 'docs'] });
  for (const input of [
    'preview', '//preview', '/preview//docs', '/preview//', '/preview/../docs', '/preview/./docs',
    '/Preview', '/CON', '/[slug]', '/preview%2fdocs', '/preview?next=/docs', '/preview#section', '/preview\\docs',
  ]) {
    assert.throws(() => normalizeBasePath(input), undefined, `unsafe base path should be rejected: ${input}`);
  }
});

test('base-path build mirrors prefixed URLs on disk and rewrites HTML, CSS, assets, and metadata', async () => {
  const result = spawnSync(process.execPath, ['scripts/build.mjs', '--base-path', '/preview/'], {
    cwd: projectRoot,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(result.status, 0, `base-path build should succeed:\n${result.stdout}\n${result.stderr}`);

  const output = path.join(projectRoot, 'dist-basepath', 'preview');
  const [home, docs, notFound] = await Promise.all([
    readFile(path.join(output, 'index.html'), 'utf8'),
    readFile(path.join(output, 'docs', 'index.html'), 'utf8'),
    readFile(path.join(output, '404.html'), 'utf8'),
  ]);
  assert.match(home, /href="\/preview\/docs\/"/);
  assert.match(home, /href="\/preview\/docs\/layouts\/"/);
  assert.match(home, /href="\/preview\/favicon\.svg"/);
  assert.match(home, /href="\/preview\/assets\/site-[\w-]+\.css"/);
  assert.match(home, /href="\/preview\/assets\/home-[\w-]+\.css"/);
  assert.match(home, /href="\/preview\/assets\/counter-[\w-]+\.css"/);
  assert.match(home, /<script type="module" src="\/preview\/assets\/entry-[\w-]+\.js"/);
  assert.match(docs, /href="\/preview\/docs\/layouts\/"/);
  assert.match(docs, /href="https:\/\/example\.test\/preview\/docs\/"/);
  assert.match(docs, /property="og:url" content="https:\/\/example\.test\/preview\/docs\/"/);
  assert.match(notFound, /href="\/preview\/"/);
  assert.doesNotMatch(docs, /<script\b/i, 'a prefixed route without islands omits the browser bundle');
  assert.doesNotMatch(notFound, /<script\b/i, 'the prefixed 404 output omits the browser bundle');
  for (const html of [home, docs, notFound]) {
    assert.doesNotMatch(html, /\/preview\/preview\//, 'the prefix is applied exactly once');
  }

  const stylesheetMatch = home.match(/href="(\/preview\/assets\/site-[\w-]+\.css)"/);
  assert.ok(stylesheetMatch);
  const stylesheetFile = path.join(output, 'assets', path.basename(stylesheetMatch[1]));
  const stylesheet = await readFile(stylesheetFile, 'utf8');
  assert.match(stylesheet, /url\(\/preview\/assets\/route-mark-[\w-]+\.svg\)/, 'CSS-referenced assets include the base URL');
  assert.match(stylesheet, /url\(\/preview\/assets\/ibm-plex-sans-latin-wght-normal-[\w-]+\.woff2\)/, 'CSS font URLs include the base URL');
  assert.deepEqual(
    await readFile(path.join(output, 'favicon.svg')),
    await readFile(path.join(projectRoot, 'public', 'favicon.svg')),
    'public assets are placed under the matching physical prefix directory',
  );
  await assert.rejects(readFile(path.join(projectRoot, 'dist-basepath', 'index.html')), { code: 'ENOENT' });
});
