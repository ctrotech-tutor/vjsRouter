import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverRoutes, normalizeRequestPath, resolveRoute } from './routes.mjs';

async function makePages(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'route-contract-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  return root;
}

test('maps index documents to deterministic routes and output files', async (t) => {
  const root = await makePages(t, {
    'index.html': '<!doctype html><title>Home</title>',
    'about/index.html': '<!doctype html><title>About</title>',
    'guides/first-steps/index.html': '<!doctype html><title>Guide</title>',
    '_layout.html': '<!doctype html><title>Layout</title>',
    '404.html': '<!doctype html><title>Not found</title>',
  });

  const manifest = await discoverRoutes(root);
  assert.deepEqual(manifest.routes, [
    { pathname: '/', source: 'index.html', output: 'index.html' },
    { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
    {
      pathname: '/guides/first-steps/',
      source: 'guides/first-steps/index.html',
      output: 'guides/first-steps/index.html',
    },
  ]);
  assert.equal(manifest.layout, '_layout.html');
  assert.equal(manifest.notFound, '404.html');
});

test('requires a root index page', async (t) => {
  const root = await makePages(t, { 'about/index.html': '<!doctype html>' });
  await assert.rejects(discoverRoutes(root), /Missing root page/);
});

test('rejects non-index HTML files instead of silently inventing routes', async (t) => {
  const root = await makePages(t, {
    'index.html': '<!doctype html>',
    'about.html': '<!doctype html>',
  });
  await assert.rejects(discoverRoutes(root), /Pages must be named index\.html/);
});

test('rejects non-portable and reserved route directory names', async (t) => {
  for (const directory of ['About', 'getting_started', 'two words', '[id]', '.hidden']) {
    const root = await makePages(t, {
      'index.html': '<!doctype html>',
      [`${directory}/index.html`]: '<!doctype html>',
    });
    await assert.rejects(discoverRoutes(root), /Invalid route directory/);
  }
});

test('rejects symlinks and does not follow them into other directories', async (t) => {
  const root = await makePages(t, { 'index.html': '<!doctype html>' });
  const outside = await mkdtemp(path.join(os.tmpdir(), 'route-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'index.html'), '<!doctype html>');
  await symlink(outside, path.join(root, 'linked'));
  await assert.rejects(discoverRoutes(root), /Symbolic links are not allowed/);
});

test('normalizes canonical paths, index aliases, duplicate slashes, and query strings', () => {
  assert.deepEqual(normalizeRequestPath('/'), {
    pathname: '/', search: '', hash: '', needsRedirect: false,
  });
  assert.deepEqual(normalizeRequestPath('/about?from=nav'), {
    pathname: '/about/', search: '?from=nav', hash: '', needsRedirect: true,
  });
  assert.equal(normalizeRequestPath('/guides//first-steps/index.html').pathname, '/guides/first-steps/');
  assert.equal(normalizeRequestPath('/index.html').pathname, '/');
  assert.equal(normalizeRequestPath('/about/').needsRedirect, false);
});

test('rejects malformed, encoded-separator, and traversal path segments', () => {
  for (const requestTarget of ['/bad%escape/', '/about%2Fother/', '/a%5Cb/', '/%2e%2e/private/']) {
    assert.throws(() => normalizeRequestPath(requestTarget), /Malformed percent escape|Unsafe route path segment/);
  }
  assert.throws(() => normalizeRequestPath('//example.com/path'), /single slash/);
  assert.throws(() => normalizeRequestPath('https://example.com/path'), /single slash/);
});

test('resolves pages, redirects aliases while preserving search, and returns not-found otherwise', async (t) => {
  const root = await makePages(t, {
    'index.html': '<!doctype html>',
    'about/index.html': '<!doctype html>',
  });
  const manifest = await discoverRoutes(root);

  assert.deepEqual(resolveRoute(manifest, '/about/'), {
    kind: 'page',
    route: { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  });
  const redirect = resolveRoute(manifest, '/about?source=header');
  assert.equal(redirect.kind, 'redirect');
  assert.equal(redirect.statusCode, 308);
  assert.equal(redirect.location, '/about/?source=header');
  assert.equal(resolveRoute(manifest, '/missing/').kind, 'not-found');
});
