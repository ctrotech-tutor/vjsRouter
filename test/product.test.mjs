import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSite, checkSite } from '../lib/build/build.js';
import { composeLayout } from '../lib/html/compose.js';
import { discoverSite } from '../lib/routes/discover.js';
import { normalizeRequestPath, resolveRoute } from '../lib/routes/resolve.js';
import { startDevServer } from '../lib/dev-server/server.js';

const layout = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Site shell</title>
  <!-- vjs:head -->
</head>
<body>
  <header>Shared header</header>
  <main><!-- vjs:content --></main>
</body>
</html>`;

const page = (title, content) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${title}">
</head>
<body>${content}</body>
</html>`;

async function makeProject(t, { withLayout = true, customNotFound = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pages = path.join(root, 'src', 'pages');
  await mkdir(path.join(pages, 'about'), { recursive: true });
  await mkdir(path.join(root, 'public', 'assets'), { recursive: true });
  await writeFile(path.join(pages, 'index.html'), page('Home', '<h1>Home page</h1>'));
  await writeFile(path.join(pages, 'about', 'index.html'), page('About', '<h1>About page</h1>'));
  if (withLayout) await writeFile(path.join(pages, '_layout.html'), layout);
  if (customNotFound) await writeFile(path.join(pages, '404.html'), page('Not found', '<h1>Custom not found</h1>'));
  await writeFile(path.join(root, 'public', 'assets', 'site.css'), 'body { color: #123; }');
  return root;
}

test('discovers one deterministic manifest for routes, layout, 404, and assets', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  assert.deepEqual(manifest.routes.map(({ pathname, source, output }) => ({ pathname, source, output })), [
    { pathname: '/', source: 'index.html', output: 'index.html' },
    { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  ]);
  assert.equal(manifest.layout, '_layout.html');
  assert.equal(manifest.notFound, '404.html');
  assert.deepEqual(manifest.assets.map((asset) => asset.urlPath), ['/assets/site.css']);
});

test('normalizes URLs without using request paths as filesystem paths', () => {
  assert.deepEqual(normalizeRequestPath('/about?from=nav'), {
    pathname: '/about/', search: '?from=nav', hash: '', needsRedirect: true,
  });
  assert.equal(normalizeRequestPath('/about/index.html').pathname, '/about/');
  assert.throws(() => normalizeRequestPath('/a%2Fb/'), /Unsafe route path segment/);
  assert.throws(() => normalizeRequestPath('/%2e%2e/private/'), /Unsafe route path segment/);
});

test('resolves canonical pages, redirects aliases, and distinguishes missing paths', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  assert.equal(resolveRoute(manifest, '/about/').kind, 'page');
  assert.deepEqual(resolveRoute(manifest, '/about?from=nav'), {
    kind: 'redirect',
    statusCode: 308,
    location: '/about/?from=nav',
    route: { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  });
  assert.equal(resolveRoute(manifest, '/missing/').kind, 'not-found');
});

test('validates full HTML documents even when no layout is configured', async (t) => {
  const root = await makeProject(t, { withLayout: false });
  await checkSite(root);
  await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), '<h1>Only a fragment</h1>');
  await assert.rejects(checkSite(root), /complete HTML document/);
});

test('composes page metadata and body into the shared layout', () => {
  const output = composeLayout(layout, page('About', '<h1>About page</h1>'));
  assert.match(output, /<title>About<\/title>/);
  assert.match(output, /<meta name="description" content="About">/);
  assert.match(output, /<header>Shared header<\/header>/);
  assert.match(output, /<h1>About page<\/h1>/);
  assert.doesNotMatch(output, /vjs:(head|content)/);
});

test('without a layout, build preserves source HTML and emits a built-in 404 page', async (t) => {
  const root = await makeProject(t, { withLayout: false, customNotFound: false });
  const source = await readFile(path.join(root, 'src', 'pages', 'about', 'index.html'), 'utf8');
  const { outputDirectory } = await buildSite(root);
  const output = await readFile(path.join(outputDirectory, 'about', 'index.html'), 'utf8');
  const notFound = await readFile(path.join(outputDirectory, '404.html'), 'utf8');
  assert.equal(output, source);
  assert.match(notFound, /<title>Page not found<\/title>/);
});

test('build writes clean URLs as directory indexes, copies assets, and emits a 404 page', async (t) => {
  const root = await makeProject(t);
  const { manifest, outputDirectory } = await buildSite(root);
  const home = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
  const about = await readFile(path.join(outputDirectory, 'about', 'index.html'), 'utf8');
  const notFound = await readFile(path.join(outputDirectory, '404.html'), 'utf8');
  const css = await readFile(path.join(outputDirectory, 'assets', 'site.css'), 'utf8');

  assert.equal(manifest.routes.length, 2);
  assert.match(home, /<h1>Home page<\/h1>/);
  assert.match(about, /<h1>About page<\/h1>/);
  assert.match(about, /<header>Shared header<\/header>/);
  assert.match(notFound, /<h1>Custom not found<\/h1>/);
  assert.equal(css, 'body { color: #123; }');
});

test('failed builds leave the previous output intact', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'previous-build.txt'), 'keep this until the next build succeeds');
  await writeFile(path.join(root, 'src', 'pages', '_layout.html'), '<!doctype html><html><head></head><body></body></html>');

  await assert.rejects(buildSite(root), /vjs:head/);
  assert.equal(await readFile(path.join(output, 'previous-build.txt'), 'utf8'), 'keep this until the next build succeeds');
});

test('rejects output collisions between pages and public files', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'index.html'), '<!doctype html>');
  await assert.rejects(checkSite(root), /collide/);
});

test('rejects file-versus-directory output collisions', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'about'), 'not a directory');
  await assert.rejects(checkSite(root), /conflicts with file/);
});

test('serves pages, redirects, assets, 404s, and method errors from the shared manifest', async (t) => {
  const root = await makeProject(t);
  const manifest = await checkSite(root);
  const server = await startDevServer(root, manifest, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeBody = await home.text();
  assert.match(homeBody, /<h1>Home page<\/h1>/);

  const head = await fetch(`${base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(homeBody)));
  assert.equal(await head.text(), '');

  const badPath = await fetch(`${base}/bad%2Fsegment/`);
  assert.equal(badPath.status, 400);

  const redirect = await fetch(`${base}/about?from=nav`, { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/about/?from=nav');

  const about = await fetch(`${base}/about/`);
  assert.equal(about.status, 200);
  assert.match(await about.text(), /<h1>About page<\/h1>/);

  const asset = await fetch(`${base}/assets/site.css`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(await asset.text(), 'body { color: #123; }');

  const missing = await fetch(`${base}/missing/`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Custom not found/);

  const post = await fetch(`${base}/`, { method: 'POST' });
  assert.equal(post.status, 405);
});
