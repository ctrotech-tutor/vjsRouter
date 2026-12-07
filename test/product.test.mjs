import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSite, checkSite } from '../lib/build/build.js';
import { composeLayout } from '../lib/html/compose.js';
import { rewriteCssUrls, rewriteHtmlUrls } from '../lib/html/urls.js';
import { discoverSite } from '../lib/routes/discover.js';
import { normalizeRequestPath, resolveRoute } from '../lib/routes/resolve.js';
import { startDevServer } from '../lib/dev-server/server.js';
import { DevSiteState, startSiteWatcher } from '../lib/dev-server/watch.js';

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
  assert.equal(manifest.pagesDirectory, path.join(root, 'src', 'pages'));
  assert.equal(manifest.publicDirectory, path.join(root, 'public'));
  assert.equal(manifest.outputDirectory, path.join(root, 'dist'));
  assert.equal(manifest.basePath, '/');
  assert.deepEqual(manifest.routes.map(({ pathname, source, output }) => ({ pathname, source, output })), [
    { pathname: '/', source: 'index.html', output: 'index.html' },
    { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  ]);
  assert.equal(manifest.layout, '_layout.html');
  assert.equal(manifest.notFound, '404.html');
  assert.deepEqual(manifest.assets.map((asset) => asset.urlPath), ['/assets/site.css']);
});

test('configures source, public, and output directories across checks, builds, and dev watching', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-config-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pagesDirectory = path.join(root, 'content', 'pages');
  const publicDirectory = path.join(root, 'static-files');
  const outputDirectory = path.join(root, 'release', 'site');
  await mkdir(pagesDirectory, { recursive: true });
  await mkdir(publicDirectory, { recursive: true });
  await writeFile(path.join(pagesDirectory, 'index.html'), page('Configured home', '<h1>Configured home</h1><a href="/about/">About</a>'));
  const configuredLayout = layout.replace('<title>Site shell</title>', '<link rel="stylesheet" href="/assets/site.css"><title>Site shell</title>');
  await writeFile(path.join(pagesDirectory, '_layout.html'), configuredLayout);
  await writeFile(path.join(pagesDirectory, '404.html'), page('Configured not found', '<h1>Configured 404</h1><a href="/">Home</a>'));
  await writeFile(path.join(publicDirectory, 'site.txt'), 'configured public directory');
  await writeFile(path.join(publicDirectory, 'site.css'), 'body { background: url("/images/site.svg"); }');
  const configPath = path.join(root, 'vjsrouter.config.json');
  const writeConfig = (settings) => writeFile(configPath, `${JSON.stringify(settings, null, 2)}\n`);
  const initialSettings = {
    pagesDirectory: 'content/pages',
    publicDirectory: 'static-files',
    outputDirectory: 'release/site',
    basePath: '/docs',
  };
  await writeConfig(initialSettings);

  const manifest = await checkSite(root);
  assert.equal(manifest.pagesDirectory, pagesDirectory);
  assert.equal(manifest.publicDirectory, publicDirectory);
  assert.equal(manifest.outputDirectory, outputDirectory);
  assert.equal(manifest.basePath, '/docs/');
  assert.equal(manifest.routes[0].pathname, '/docs/');
  assert.equal(manifest.assets.find((asset) => asset.source === 'site.txt').urlPath, '/docs/site.txt');
  const built = await buildSite(root);
  assert.equal(built.outputDirectory, outputDirectory);
  const builtHome = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
  assert.match(builtHome, /Configured home/);
  assert.match(builtHome, /Shared header/);
  assert.match(builtHome, /href="\/docs\/assets\/site\.css"/);
  assert.match(builtHome, /href="\/docs\/about\/"/);
  assert.match(await readFile(path.join(outputDirectory, '404.html'), 'utf8'), /href="\/docs\/"/);
  assert.equal(await readFile(path.join(outputDirectory, 'site.txt'), 'utf8'), 'configured public directory');
  assert.equal(
    await readFile(path.join(outputDirectory, 'site.css'), 'utf8'),
    'body { background: url("/docs/images/site.svg"); }',
  );

  const waiters = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 25,
    onUpdate: (state) => waiters.splice(0).forEach((resolve) => resolve(state)),
  });
  const server = await startDevServer(watcher.state, { host: '127.0.0.1', port: 0 });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const baseAlias = await fetch(`${base}/docs?from=nav`, { redirect: 'manual' });
  assert.equal(baseAlias.status, 308);
  assert.equal(baseAlias.headers.get('location'), '/docs/?from=nav');
  const prefixedHome = await fetch(`${base}/docs/`);
  assert.equal(prefixedHome.status, 200);
  const prefixedHomeHtml = await prefixedHome.text();
  assert.match(prefixedHomeHtml, /href="\/docs\/about\/"/);
  assert.match(prefixedHomeHtml, /__vjsrouter\/client\.js\?v=\d+/);
  const reloadClientPath = prefixedHomeHtml.match(/src="(\/docs\/__vjsrouter\/client\.js\?v=\d+)"/)?.[1];
  assert.ok(reloadClientPath);
  const reloadClient = await fetch(`${base}${reloadClientPath}`);
  assert.match(await reloadClient.text(), /\/docs\/__vjsrouter\/events/);
  assert.equal((await fetch(`${base}/`)).status, 404);
  const baseCss = await fetch(`${base}/docs/site.css`);
  assert.match(await baseCss.text(), /\/docs\/images\/site\.svg/);
  const waitForUpdate = () => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for a configuration update.')), 3000);
    waiters.push((state) => {
      clearTimeout(timeout);
      resolve(state);
    });
  });

  try {
    const alternatePages = path.join(root, 'alternate', 'pages');
    const alternatePublic = path.join(root, 'alternate', 'assets');
    await mkdir(path.join(alternatePages, 'about'), { recursive: true });
    await mkdir(alternatePublic, { recursive: true });
    await writeFile(path.join(alternatePages, 'index.html'), page('Alternate home', '<h1>Alternate home</h1>'));
    await writeFile(path.join(alternatePages, 'about', 'index.html'), page('About', '<h1>About from alternate pages</h1>'));
    await writeFile(path.join(alternatePublic, 'alternate.txt'), 'alternate public directory');

    let updated = waitForUpdate();
    await writeConfig({
      pagesDirectory: 'alternate/pages',
      publicDirectory: 'alternate/assets',
      outputDirectory: 'alternate/build',
      basePath: '/manual/v2',
    });
    await updated;
    assert.equal(watcher.state.error, null);
    assert.equal(watcher.state.manifest.pagesDirectory, alternatePages);
    assert.equal(watcher.state.manifest.basePath, '/manual/v2/');

    const about = await fetch(`${base}/manual/v2/about/`);
    assert.equal(about.status, 200);
    const aboutHtml = await about.text();
    assert.match(aboutHtml, /About from alternate pages/);
    assert.match(aboutHtml, /src="\/manual\/v2\/__vjsrouter\/client\.js\?v=\d+"/);
    const asset = await fetch(`${base}/manual/v2/alternate.txt`);
    assert.equal(await asset.text(), 'alternate public directory');
    assert.equal((await fetch(`${base}/alternate.txt`)).status, 404);

    updated = waitForUpdate();
    const guides = path.join(alternatePages, 'guides');
    await mkdir(guides);
    await writeFile(path.join(guides, 'index.html'), page('Guides', '<h1>Guides</h1>'));
    await updated;
    assert.equal((await fetch(`${base}/manual/v2/guides/`)).status, 200);
  } finally {
    watcher.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('accepts a UTF-8 BOM in a Windows-authored project configuration file', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await writeFile(configPath, `\uFEFF${JSON.stringify({ basePath: '/docs' })}`, 'utf8');

  const manifest = await checkSite(root);
  assert.equal(manifest.basePath, '/docs/');
  assert.equal(manifest.routes.find((route) => route.source === 'index.html')?.pathname, '/docs/');
});

test('rejects invalid project configuration rather than silently using defaults', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');

  await writeFile(configPath, JSON.stringify({ pagesDirectory: 'src/pages' }));
  const partial = await checkSite(root);
  assert.equal(partial.publicDirectory, path.join(root, 'public'));
  assert.equal(partial.outputDirectory, path.join(root, 'dist'));

  await writeFile(configPath, '{ invalid json');
  await assert.rejects(checkSite(root), /Could not parse vjsrouter\.config\.json/);

  await writeFile(configPath, JSON.stringify({ pagesDirectory: '../outside' }));
  await assert.rejects(checkSite(root), /cannot contain "\.\."/);

  await writeFile(configPath, JSON.stringify({ outputDirectory: 'src/pages/generated' }));
  await assert.rejects(checkSite(root), /must not overlap/);

  await writeFile(configPath, JSON.stringify({ pageDirectory: 'src/pages' }));
  await assert.rejects(checkSite(root), /unknown setting "pageDirectory"/);

  await writeFile(configPath, JSON.stringify({ outputDirectory: '.git' }));
  await assert.rejects(checkSite(root), /cannot overlap the config file, \.git, or node_modules/);

  await writeFile(configPath, JSON.stringify({ pagesDirectory: root }));
  await assert.rejects(checkSite(root), /must be relative to the project directory/);

  const linkedPages = path.join(root, 'linked-pages');
  await symlink(path.join(root, 'src', 'pages'), linkedPages, process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(configPath, JSON.stringify({ pagesDirectory: 'linked-pages' }));
  await assert.rejects(checkSite(root), /cannot pass through symbolic link/);

  await writeFile(configPath, JSON.stringify({ basePath: '//docs/' }));
  await assert.rejects(checkSite(root), /basePath.*must start with one slash/);

  await writeFile(configPath, JSON.stringify({ basePath: '/Docs/' }));
  await assert.rejects(checkSite(root), /basePath.*segments must use lower-case/);

  await writeFile(configPath, JSON.stringify({ basePath: '/docs?preview=1' }));
  await assert.rejects(checkSite(root), /basePath.*must not contain/);
});

test('prefixes local root-relative HTML and CSS URLs without reformatting other source', () => {
  const source = '<!doctype html>\n<html><head>\n<link href="/css/site.css">\n<link href="/manual/already.css">\n<link href="//cdn.example.test/site.css">\n<style>\n.hero { background: url(\'/img/hero.svg\'); }\n</style>\n</head><body>\n<a href="/about/?from=top#intro">About</a>\n<img src="/img/photo.jpg" srcset="/img/small.jpg 1x, /img/large.jpg 2x, //cdn.example.test/remote.jpg 3x, data:image/svg+xml,%3Csvg 4x">\n<link rel="preload" as="image" imagesrcset="/img/hero-small.jpg 1x, /manual/hero-current.jpg 1.5x, /img/hero-large.jpg 2x, //cdn.example.test/hero.jpg 3x">\n<div style="background-image: url(/img/pattern.svg)"></div>\n<a href="#section">Section</a><a href="https://example.test/page">External</a>\n<p>  Keep this whitespace.  </p>\n</body></html>';
  const rewritten = rewriteHtmlUrls(source, '/manual/');

  assert.match(rewritten, /href="\/manual\/css\/site\.css"/);
  assert.match(rewritten, /href="\/manual\/already\.css"/);
  assert.match(rewritten, /href="\/\/cdn\.example\.test\/site\.css"/);
  assert.match(rewritten, /href="\/manual\/about\/\?from=top#intro"/);
  assert.match(rewritten, /src="\/manual\/img\/photo\.jpg"/);
  assert.match(rewritten, /srcset="\/manual\/img\/small\.jpg 1x, \/manual\/img\/large\.jpg 2x, \/\/cdn\.example\.test\/remote\.jpg 3x, data:image\/svg\+xml,%3Csvg 4x"/);
  assert.match(rewritten, /imagesrcset="\/manual\/img\/hero-small\.jpg 1x, \/manual\/hero-current\.jpg 1\.5x, \/manual\/img\/hero-large\.jpg 2x, \/\/cdn\.example\.test\/hero\.jpg 3x"/);
  assert.match(rewritten, /url\('\/manual\/img\/hero\.svg'\)/);
  assert.match(rewritten, /url\(\/manual\/img\/pattern\.svg\)/);
  assert.match(rewritten, /href="#section"/);
  assert.match(rewritten, /href="https:\/\/example\.test\/page"/);
  assert.ok(rewritten.includes('<p>  Keep this whitespace.  </p>'));

  const css = '@import "/css/base.css";\n.hero { background: url(\'/img/hero.svg\'); }\n.external { background: url(//cdn.example.test/image.svg); }\n';
  assert.equal(
    rewriteCssUrls(css, '/manual/'),
    '@import "/manual/css/base.css";\n.hero { background: url(\'/manual/img/hero.svg\'); }\n.external { background: url(//cdn.example.test/image.svg); }\n',
  );
});

test('normalizes request-target paths once and never turns them into filesystem paths', () => {
  const cases = [
    ['/about?from=nav', { pathname: '/about/', assetPathname: '/about', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/about/index.html?from=nav', { pathname: '/about/', assetPathname: '/about/index.html', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/about//?from=nav', { pathname: '/about/', assetPathname: '/about/', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/%61bout/', { pathname: '/about/', assetPathname: '/about/', search: '', hash: '', needsRedirect: true }],
    ['/about?from=a%2Fb#section', { pathname: '/about/', assetPathname: '/about', search: '?from=a%2Fb', hash: '#section', needsRedirect: true }],
    ['/%252e%252e/', { pathname: '/%252e%252e/', assetPathname: '/%252e%252e/', search: '', hash: '', needsRedirect: false }],
    ['/guide%3Fpart/', { pathname: '/guide%3Fpart/', assetPathname: '/guide%3Fpart/', search: '', hash: '', needsRedirect: false }],
    ['/café/', { pathname: '/caf%C3%A9/', assetPathname: '/caf%C3%A9/', search: '', hash: '', needsRedirect: true }],
    ['/%E2%98%83/', { pathname: '/%E2%98%83/', assetPathname: '/%E2%98%83/', search: '', hash: '', needsRedirect: false }],
  ];

  for (const [requestTarget, expected] of cases) {
    assert.deepEqual(normalizeRequestPath(requestTarget), expected, requestTarget);
    const canonical = normalizeRequestPath(expected.pathname);
    assert.equal(canonical.pathname, expected.pathname, `${requestTarget} must normalize idempotently`);
    assert.equal(canonical.needsRedirect, false, `${requestTarget} canonical path must not redirect again`);
    const canonicalAssetPath = normalizeRequestPath(expected.assetPathname);
    assert.equal(canonicalAssetPath.assetPathname, expected.assetPathname,
      `${requestTarget} asset pathname must normalize idempotently`);
  }
});

test('canonicalizes route aliases while preserving queries and rejecting unsafe paths', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);

  const resolutions = [
    ['/', 'page'],
    ['/about/', 'page'],
    ['/about', 'redirect', '/about/'],
    ['/about/index.html?from=nav', 'redirect', '/about/?from=nav'],
    ['/about//?from=nav', 'redirect', '/about/?from=nav'],
    ['/%61bout/?from=a%2Fb', 'redirect', '/about/?from=a%2Fb'],
    ['/index.html?from=nav', 'redirect', '/?from=nav'],
    ['/About/', 'not-found'],
    ['/missing/', 'not-found'],
  ];
  for (const [requestTarget, expectedKind, expectedLocation] of resolutions) {
    const result = resolveRoute(manifest, requestTarget);
    assert.equal(result.kind, expectedKind, requestTarget);
    if (expectedLocation) assert.equal(result.location, expectedLocation, requestTarget);
  }

  const unsafePaths = [
    ['/a%2Fb/', /Unsafe route path segment/],
    ['/a%2fb/', /Unsafe route path segment/],
    ['/a%5Cb/', /Unsafe route path segment/],
    ['/a%5cb/', /Unsafe route path segment/],
    [String.raw`/a\b/`, /Unsafe route path segment/],
    ['/./about/', /Unsafe route path segment/],
    ['/../about/', /Unsafe route path segment/],
    ['/%2e/about/', /Unsafe route path segment/],
    ['/%2E%2e/about/', /Unsafe route path segment/],
    ['/a%00/', /Unsafe route path segment/],
    ['/a%1F/', /Unsafe route path segment/],
    ['/a%7F/', /Unsafe route path segment/],
    ['/%2e%2e/private/', /Unsafe route path segment/],
    ['/%ZZ/', /Malformed percent escape/],
    ['//example.com/', /single slash/],
  ];
  for (const [requestTarget, expectedError] of unsafePaths) {
    assert.throws(() => normalizeRequestPath(requestTarget), expectedError);
  }
});

test('route directory names remain lower-case ASCII kebab-case without implicit Unicode normalization', async (t) => {
  const root = await makeProject(t);
  const pages = path.join(root, 'src', 'pages');
  const invalidSegments = [
    'Uppercase',
    'café',
    '東京',
    'cafe\u0301',
    'under_score',
    'double--hyphen',
    'trailing-',
    '.hidden',
    'v1.0',
  ];

  for (const segment of invalidSegments) {
    const directory = path.join(pages, segment);
    await mkdir(directory);
    await assert.rejects(
      discoverSite(root),
      /Use lower-case ASCII letters and digits separated by single hyphens/,
      `expected ${JSON.stringify(segment)} to be rejected without normalization`,
    );
    await rm(directory, { recursive: true });
  }

  for (const segment of ['getting-started', 'v2']) {
    const directory = path.join(pages, segment);
    await mkdir(directory);
    await writeFile(path.join(directory, 'index.html'), page(segment, `<h1>${segment}</h1>`));
  }
  const manifest = await discoverSite(root);
  assert.ok(manifest.routes.some(({ pathname }) => pathname === '/getting-started/'));
  assert.ok(manifest.routes.some(({ pathname }) => pathname === '/v2/'));
});

test('rejects unsupported page paths and symbolic links', async (t) => {
  const root = await makeProject(t);
  const pages = path.join(root, 'src', 'pages');
  await mkdir(path.join(pages, 'Bad Name'));
  await assert.rejects(discoverSite(root), /Invalid route directory/);
  await rm(path.join(pages, 'Bad Name'), { recursive: true });

  await writeFile(path.join(pages, 'draft.html'), '<!doctype html>');
  await assert.rejects(discoverSite(root), /Pages must be named index.html/);
  await rm(path.join(pages, 'draft.html'));

  await symlink(
    path.join(root, 'public'),
    path.join(pages, 'external'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await assert.rejects(discoverSite(root), /Symbolic links are not allowed/);
});

test('resolves canonical pages, redirects aliases, and returns not-found otherwise', async (t) => {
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
  await assert.rejects(
    checkSite(root),
    /Invalid page about\/index\.html: Page about\/index\.html must be a complete HTML document/,
  );
});

test('composes page metadata and body into the shared layout', () => {
  const output = composeLayout(layout, page('About', '<h1>About page</h1>'));
  assert.match(output, /<title>About<\/title>/);
  assert.match(output, /<meta name="description" content="About">/);
  assert.match(output, /<header>Shared header<\/header>/);
  assert.match(output, /<h1>About page<\/h1>/);
  assert.doesNotMatch(output, /vjs:(head|content)/);
});

test('composes representative HTML without corrupting scripts, styles, SVG, comments, or Unicode', () => {
  const richPage = page(
    'Rich page',
    '<!-- retain this comment --><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle></svg>' +
      '<script>if (1 < 2) window.ready = true;</script><noscript><p>JavaScript is optional.</p></noscript>' +
      '<p>こんにちは, café &amp; tea</p>',
  ).replace('</head>', '<style>body { color: rgb(1, 2, 3); }</style></head>');
  const output = composeLayout(layout, richPage);

  assert.match(output, /<!-- retain this comment -->/);
  assert.match(output, /if \(1 < 2\) window\.ready = true;/);
  assert.match(output, /<style>body \{ color: rgb\(1, 2, 3\); \}<\/style>/);
  assert.match(output, /<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"><\/circle><\/svg>/);
  assert.match(output, /<noscript><p>JavaScript is optional\.<\/p><\/noscript>/);
  assert.match(output, /こんにちは, café &amp; tea/);
});

test('deduplicates matching document metadata and rejects conflicts', () => {
  const output = composeLayout(layout, page('About', '<h1>About page</h1>'));
  assert.equal((output.match(/<meta charset=/g) ?? []).length, 1);
  assert.equal((output.match(/<meta name="viewport"/g) ?? []).length, 1);

  const conflictingViewport = page('About', '<h1>About page</h1>').replace(
    'content="width=device-width, initial-scale=1"',
    'content="width=device-width, initial-scale=2"',
  );
  assert.throws(() => composeLayout(layout, conflictingViewport), /conflicting <meta viewport>/);
});

test('layout validation errors identify the page and layout source paths', async (t) => {
  const root = await makeProject(t);
  await writeFile(
    path.join(root, 'src', 'pages', '_layout.html'),
    layout.replace('<!-- vjs:head -->', '<!-- vjs:hed -->\n  <!-- vjs:head -->'),
  );
  await assert.rejects(
    checkSite(root),
    /Could not compose index\.html with _layout\.html: Unknown layout marker/,
  );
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

test('failed builds leave the previous output intact and release the build lock', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'previous-build.txt'), 'keep this until the next build succeeds');
  await writeFile(path.join(root, 'src', 'pages', '_layout.html'), '<!doctype html><html><head></head><body></body></html>');

  await assert.rejects(buildSite(root), /vjs:head/);
  assert.equal(await readFile(path.join(output, 'previous-build.txt'), 'utf8'), 'keep this until the next build succeeds');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('serializes overlapping builds targeting the same output directory', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const results = await Promise.allSettled([buildSite(root), buildSite(root)]);

  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  const rejected = results.find(({ status }) => status === 'rejected');
  assert.ok(rejected && rejected.status === 'rejected');
  assert.match(rejected.reason.message, /already running or left an interrupted lock/);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('refuses a pre-existing build lock without touching the current output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'current.txt'), 'keep existing output');
  await mkdir(lock);
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: 123, startedAt: 'interrupted' }));

  await assert.rejects(buildSite(root), /If no build is active, remove that lock directory and retry/);
  assert.equal(await readFile(path.join(output, 'current.txt'), 'utf8'), 'keep existing output');
  assert.equal(await readFile(path.join(lock, 'owner.json'), 'utf8'), JSON.stringify({ pid: 123, startedAt: 'interrupted' }));
});

test('rejects output collisions between pages and public files', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'index.html'), '<!doctype html>');
  await assert.rejects(checkSite(root), /collide/);
});

test('reserves the base-prefixed dev-server endpoint namespace from public assets', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await writeFile(configPath, JSON.stringify({ basePath: '/docs/' }));
  const reserved = path.join(root, 'public', 'docs', '__vjsrouter');
  await mkdir(reserved, { recursive: true });
  await writeFile(path.join(reserved, 'events'), 'public content');
  await assert.rejects(checkSite(root), /conflicts with file docs\/__vjsrouter/);
});

test('rejects file-versus-directory output collisions', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'about'), 'not a directory');
  await assert.rejects(checkSite(root), /conflicts with file/);
});

test('serves pages, redirects, assets, 404s, and method errors from the shared manifest', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const requestRawPath = (requestPath) => new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: address.port, path: requestPath }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('end', () => resolve({
        statusCode: response.statusCode,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    request.once('error', reject);
    request.end();
  });

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeBody = await home.text();
  assert.match(homeBody, /<h1>Home page<\/h1>/);

  const encodedDevClient = await requestRawPath('/%5F%5Fvjsrouter/client.js');
  assert.equal(encodedDevClient.statusCode, 200, 'percent-encoded unreserved characters must resolve consistently for dev endpoints');
  assert.match(encodedDevClient.body, /new EventSource/);

  const head = await fetch(`${base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(homeBody)));
  assert.equal(await head.text(), '');

  const badPath = await fetch(`${base}/bad%2Fsegment/`);
  assert.equal(badPath.status, 400);

  assert.equal((await requestRawPath('/%2e%2e/assets/site.css')).statusCode, 400,
    'encoded dot segments must be rejected before URL normalization can route them to an asset');
  assert.equal((await requestRawPath('/%2e%2e/__vjsrouter/client.js')).statusCode, 400,
    'encoded dot segments must not alias the development client endpoint');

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

  const percentEncodedAsset = await requestRawPath('/assets/%73ite.css');
  assert.equal(percentEncodedAsset.statusCode, 200, 'percent-encoded unreserved path characters must resolve to the same asset');
  assert.equal(percentEncodedAsset.body, 'body { color: #123; }');
  assert.equal((await fetch(`${base}/assets/site.css/`)).status, 404,
    'a trailing slash must not turn an asset URL into an exact file match');

  const missing = await fetch(`${base}/missing/`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Custom not found/);

  const post = await fetch(`${base}/`, { method: 'POST' });
  assert.equal(post.status, 405);
});

test('development state notifies every subscriber even when one throws', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  let laterSubscriberCalled = false;
  state.subscribe(() => { throw new Error('subscriber failed'); });
  state.subscribe(() => { laterSubscriberCalled = true; });

  assert.throws(() => state.update(state.manifest, null), AggregateError);
  assert.equal(state.version, 1);
  assert.equal(laterSubscriberCalled, true);
});

test('watcher isolates callback failures and continues processing later changes', async (t) => {
  const root = await makeProject(t);
  let updateCallbacks = 0;
  let resolveFirstCallbackError;
  const firstCallbackError = new Promise((resolve) => { resolveFirstCallbackError = resolve; });
  let resolveSecondUpdate;
  const secondUpdate = new Promise((resolve) => { resolveSecondUpdate = resolve; });
  const watcherErrors = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 20,
    onUpdate: (state) => {
      updateCallbacks++;
      if (updateCallbacks === 1) throw new Error('consumer update callback failed');
      if (updateCallbacks === 2) resolveSecondUpdate(state.version);
    },
    onError: (message) => {
      watcherErrors.push(message);
      if (message.includes('consumer update callback failed')) resolveFirstCallbackError(message);
    },
  });
  t.after(() => watcher.close());
  const waitWithTimeout = (promise, message) => {
    let timeout;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(message)), 3000); }),
    ]).finally(() => clearTimeout(timeout));
  };

  await writeFile(path.join(root, 'public', 'first-change.txt'), 'first');
  const callbackError = await waitWithTimeout(firstCallbackError, 'Timed out waiting for callback error reporting.');
  assert.match(callbackError, /consumer update callback failed/);

  await writeFile(path.join(root, 'public', 'second-change.txt'), 'second');
  const version = await waitWithTimeout(secondUpdate, 'Watcher stopped refreshing after callback failure.');
  assert.ok(version >= 2);
  assert.ok(watcher.state.manifest.assets.some(({ source }) => source === 'second-change.txt'));
  assert.ok(watcherErrors.some((message) => message.includes('consumer update callback failed')));
});

test('dev watcher discovers new routes and pauses requests for invalid edits', async (t) => {
  const root = await makeProject(t);
  const waiters = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 30,
    onUpdate: (state) => waiters.splice(0).forEach((resolve) => resolve(state)),
    onError: (message) => assert.fail(message),
  });
  const server = await startDevServer(watcher.state, { host: '127.0.0.1', port: 0 });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const eventResponse = await fetch(`${base}/__vjsrouter/events?version=${watcher.state.version}`);
  assert.equal(eventResponse.status, 200);
  const eventReader = eventResponse.body.getReader();
  const readUntil = async (reader, marker) => {
    let text = '';
    const timeout = setTimeout(() => reader.cancel(), 3000);
    try {
      while (!text.includes(marker)) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`Event stream closed before ${marker}.`);
        text += new TextDecoder().decode(value);
      }
      return text;
    } finally {
      clearTimeout(timeout);
    }
  };
  let eventText = await readUntil(eventReader, ': connected');
  const readEventUntil = async (marker) => {
    const next = await readUntil(eventReader, marker);
    eventText += next;
    return eventText;
  };

  const waitForUpdate = () => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for a filesystem update.')), 3000);
    waiters.push((state) => {
      clearTimeout(timeout);
      resolve(state);
    });
  });

  try {
    let updated = waitForUpdate();
    const contactDirectory = path.join(root, 'src', 'pages', 'contact');
    await mkdir(contactDirectory);
    await writeFile(path.join(contactDirectory, 'index.html'), page('Contact', '<h1>Contact page</h1>'));
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    const contact = await fetch(`${base}/contact/`);
    assert.equal(contact.status, 200);
    const contactHtml = await contact.text();
    assert.match(contactHtml, /<h1>Contact page<\/h1>/);
    assert.match(contactHtml, /__vjsrouter\/client\.js\?v=\d+/);

    updated = waitForUpdate();
    await writeFile(path.join(root, 'public', 'watcher-check.txt'), 'asset update');
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    const asset = await fetch(`${base}/watcher-check.txt`);
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), 'asset update');

    updated = waitForUpdate();
    await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), '<h1>Temporary invalid edit</h1>');
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    assert.ok(watcher.state.error);
    const unavailable = await fetch(`${base}/about/`);
    assert.equal(unavailable.status, 503);
    const unavailableHtml = await unavailable.text();
    assert.match(unavailableHtml, /this page will refresh automatically/);
    assert.match(unavailableHtml, /__vjsrouter\/client\.js\?v=\d+/);

    updated = waitForUpdate();
    await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), page('About recovered', '<h1>Recovered page</h1>'));
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    assert.equal(watcher.state.error, null);
    const recovered = await fetch(`${base}/about/`);
    assert.equal(recovered.status, 200);
    assert.match(await recovered.text(), /<h1>Recovered page<\/h1>/);

    const staleEvents = await fetch(`${base}/__vjsrouter/events?version=0`);
    const staleReader = staleEvents.body.getReader();
    const staleUpdate = await readUntil(staleReader, `data: ${watcher.state.version}`);
    assert.match(staleUpdate, /event: update/);
    await staleReader.cancel();
  } finally {
    await eventReader.cancel();
    watcher.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
