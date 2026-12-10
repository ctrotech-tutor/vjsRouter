import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, process.env.VJS_TEST_OUTPUT_DIR ?? 'dist');
const basePath = process.env.VJS_TEST_BASE_PATH ?? '';
const appUrl = (pathname) => `${basePath}${pathname}`;
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
]);

async function resolveStaticFile(target) {
  let info;
  try {
    info = await stat(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const file = info.isDirectory() ? path.join(target, 'index.html') : target;
  let fileInfo = info;
  if (info.isDirectory()) {
    try {
      fileInfo = await stat(file);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }
  return fileInfo.isFile() ? { file, fileInfo } : null;
}

function sendFile(response, file, fileInfo, status, method) {
  const relativeFile = path.relative(outputDirectory, file);
  const isHashedAsset = path.dirname(relativeFile) === 'assets' && /-[A-Za-z0-9_-]{8,}\.[^/.]+$/.test(path.basename(file));
  response.writeHead(status, {
    'content-type': contentTypes.get(path.extname(file)) ?? 'application/octet-stream',
    'content-length': fileInfo.size,
    'cache-control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') response.end();
  else createReadStream(file).pipe(response);
}

function createStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method ?? '')) {
        response.writeHead(405, { allow: 'GET, HEAD' }).end();
        return;
      }
      const rawPath = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      let staticPath = rawPath;
      if (basePath) {
        if (rawPath === basePath) staticPath = '/';
        else if (rawPath.startsWith(`${basePath}/`)) staticPath = rawPath.slice(basePath.length);
        else staticPath = '/__outside_base_path__';
      }
      const decodedPath = decodeURIComponent(staticPath);
      const segments = decodedPath.split('/').filter(Boolean);
      if (segments.some((segment) => segment === '.' || segment === '..' || segment.includes('\\'))) {
        response.writeHead(400).end();
        return;
      }
      const target = path.resolve(outputDirectory, ...segments);
      const relative = path.relative(outputDirectory, target);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        response.writeHead(400).end();
        return;
      }
      const found = await resolveStaticFile(target);
      if (found) {
        sendFile(response, found.file, found.fileInfo, 200, request.method);
        return;
      }
      const notFound = await resolveStaticFile(path.join(outputDirectory, '404.html'));
      if (!notFound) {
        response.writeHead(404).end('Not found');
        return;
      }
      sendFile(response, notFound.file, notFound.fileInfo, 404, request.method);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Could not determine the static test server address.'));
        return;
      }
      resolve({
        server,
        origin: `http://127.0.0.1:${address.port}`,
      });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

test('initial documents are styled without JavaScript and never paint before delayed CSS', { timeout: 30_000 }, async (t) => {
  const { server, origin } = await createStaticServer();
  t.after(() => closeServer(server));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());

  const noJsContext = await browser.newContext({ javaScriptEnabled: false });
  t.after(() => noJsContext.close());
  const noJsPage = await noJsContext.newPage();
  const stylesheetResponsePromise = noJsPage.waitForResponse((response) => new URL(response.url()).pathname.endsWith('.css'));
  const fontResponsePromise = noJsPage.waitForResponse((response) => response.url().includes('ibm-plex-sans-latin-wght-normal-'));
  for (const route of [
    '/',
    '/docs/',
    '/docs/layouts/',
    '/docs/typescript/',
    '/docs/reference/',
    '/docs/reference/route-graph/',
    '/docs/reference/static-output/',
  ]) {
    const response = await noJsPage.goto(`${origin}${appUrl(route)}`, { waitUntil: 'load' });
    assert.equal(response?.status(), 200, `direct URL ${route} should load`);
    assert.equal(await response?.headerValue('cache-control'), 'no-cache', `${route} HTML should be revalidated rather than cached as immutable`);
    assert.equal(await noJsPage.locator('h1').count(), 1, `${route} should contain semantic page content without JavaScript`);
    const requiredStylesheetCount = route === '/' ? 4 : ['/docs/', '/docs/layouts/', '/docs/typescript/'].includes(route) ? 2 : 1;
    assert.equal(await noJsPage.locator('link[rel="stylesheet"]').count(), requiredStylesheetCount, `${route} should load only global and applicable module CSS`);
    const style = await noJsPage.evaluate(() => ({
      heading: getComputedStyle(document.querySelector('h1')).fontSize,
      background: getComputedStyle(document.documentElement).backgroundColor,
    }));
    assert.ok(Number.parseFloat(style.heading) > 40, `${route} should use the authored CSS (got ${style.heading})`);
    assert.equal(style.background, 'rgb(243, 242, 233)', `${route} should apply the authored background color`);
    if (route === '/') {
      assert.deepEqual(await noJsPage.locator('[data-testid="counter-value"]').allTextContents(), ['0', '4'], 'both island baselines are present without JavaScript');
      assert.equal(await noJsPage.locator('[data-testid="status-value"]').textContent(), 'Build: online', 'the second island type is also server-rendered without JavaScript');
      const localWidth = await noJsPage.locator('main').evaluate((element) => getComputedStyle(element).maxWidth);
      assert.equal(localWidth, '960px', 'the home page CSS module is delivered and applied without JavaScript');
      if (process.env.VJS_TEST_CSS_FRAMEWORK) {
        const utility = await noJsPage.locator('main > p.description, main > p[class*="_description_"]').evaluate((element) => ({
          paddingTop: getComputedStyle(element).paddingTop,
          textAlign: getComputedStyle(element).textAlign,
        }));
        assert.ok(Number.parseFloat(utility.paddingTop) > 0, `${process.env.VJS_TEST_CSS_FRAMEWORK} utilities apply without JavaScript`);
        assert.equal(utility.textAlign, 'center', `${process.env.VJS_TEST_CSS_FRAMEWORK} text utility applies without JavaScript`);
      }
    }
    if (route === '/docs/') {
      const localBorder = await noJsPage.locator('h1 + p').evaluate((element) => getComputedStyle(element).borderInlineStartWidth);
      assert.equal(localBorder, '4px', 'the docs CSS module is delivered and applied without JavaScript');
    }
    if (route === '/docs/layouts/') {
      const layoutBorder = await noJsPage.locator('article[data-route-layout="guide"]').evaluate((element) => getComputedStyle(element).borderInlineStartWidth);
      assert.equal(layoutBorder, '4px', 'nested layout CSS is inherited by generated child routes without JavaScript');
    }
  }

  await noJsPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  await noJsPage.getByRole('link', { name: 'Documentation section' }).click();
  assert.equal(new URL(noJsPage.url()).pathname, appUrl('/docs/'), 'authored navigation links preserve the configured base path without JavaScript');
  assert.equal(await noJsPage.locator('h1').textContent(), 'Documentation home');

  const hydrationPage = await browser.newPage();
  const browserErrors = [];
  const javascriptRequests = [];
  hydrationPage.on('pageerror', (error) => browserErrors.push(error.message));
  hydrationPage.on('console', (message) => {
    if (message.type() === 'error') browserErrors.push(message.text());
  });
  hydrationPage.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('.js')) javascriptRequests.push(pathname);
  });
  const clientBundleResponse = hydrationPage.waitForResponse((response) => /\/entry-[\w-]+\.js$/.test(new URL(response.url()).pathname));
  const hydrationResponse = await hydrationPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  assert.equal(hydrationResponse?.status(), 200);
  await hydrationPage.waitForFunction(() => document.querySelectorAll('[data-vjs-hydration="started"]').length === 3);
  const hydratedValues = hydrationPage.locator('[data-testid="counter-value"]');
  assert.deepEqual(await hydratedValues.allTextContents(), ['0', '4'], 'hydration preserves independent server-rendered state for multiple islands');
  const clientBundle = await clientBundleResponse;
  assert.equal(clientBundle.status(), 200, 'the route-local browser entry is served successfully');
  assert.match(await clientBundle.headerValue('content-type') ?? '', /(?:javascript|ecmascript)/i, 'the test adapter serves modules with a JavaScript MIME type');
  await hydrationPage.locator('[data-vjs-island="counter"]').nth(0).getByRole('button', { name: 'Increment' }).click();
  assert.deepEqual(await hydratedValues.allTextContents(), ['1', '4'], 'hydrated counter instances keep independent client state');
  await hydrationPage.locator('[data-vjs-island="counter"]').nth(1).getByRole('button', { name: 'Increment' }).click();
  assert.deepEqual(await hydratedValues.allTextContents(), ['1', '5'], 'multiple same-type islands share their lazy component module');
  await hydrationPage.getByRole('button', { name: 'Build: online' }).click();
  assert.equal(await hydrationPage.locator('[data-testid="status-value"]').textContent(), 'Build: offline', 'a different island type hydrates from its own lazy chunk');
  await hydrationPage.waitForFunction(() => performance.getEntriesByType('resource').some((entry) => /\/status-[\w-]+\.js$/.test(entry.name)));
  assert.ok(javascriptRequests.some((url) => /\/entry-[\w-]+\.js$/.test(url)), 'the island page loads one bootstrap entry');
  assert.equal(javascriptRequests.filter((url) => /\/counter-[\w-]+\.js$/.test(url)).length, 1, 'two counter instances fetch a single counter chunk');
  assert.equal(javascriptRequests.filter((url) => /\/status-[\w-]+\.js$/.test(url)).length, 1, 'the status island downloads one type-specific chunk');
  assert.deepEqual(browserErrors, [], 'correct hydration should not produce browser errors or recoverable markup mismatches');
  await hydrationPage.close();

  const singleTypePage = await browser.newPage();
  const singleTypeJavaScript = [];
  singleTypePage.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('.js')) singleTypeJavaScript.push(pathname);
  });
  await singleTypePage.route(`${origin}${appUrl('/')}`, async (route) => {
    const document = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
    const counterOnly = document.replace(/<div data-vjs-island="status"[^>]*>[\s\S]*?<\/div>/, '');
    assert.notEqual(counterOnly, document, 'the fixture removes the other island type from this response');
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: counterOnly });
  });
  await singleTypePage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  await singleTypePage.waitForFunction(() => document.querySelectorAll('[data-vjs-island="counter"][data-vjs-hydration="started"]').length === 2);
  await singleTypePage.locator('[data-vjs-island="counter"]').first().getByRole('button', { name: 'Increment' }).click();
  assert.equal(await singleTypePage.locator('[data-testid="counter-value"]').first().textContent(), '1');
  assert.ok(singleTypeJavaScript.some((url) => url.includes('/entry-')), 'the bounded island bootstrap still loads');
  assert.ok(singleTypeJavaScript.some((url) => url.includes('/counter-')), 'the used island type chunk loads');
  assert.ok(!singleTypeJavaScript.some((url) => url.includes('/status-')), 'a registered but unused island type is not downloaded');
  await singleTypePage.close();

  const staticRoutePage = await browser.newPage();
  const staticRouteJavaScript = [];
  staticRoutePage.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.js')) staticRouteJavaScript.push(request.url());
  });
  await staticRoutePage.goto(`${origin}${appUrl('/docs/')}`, { waitUntil: 'load' });
  assert.equal(await staticRoutePage.locator('script[type="module"]').count(), 0, 'a route without island markers has no client bootstrap script');
  assert.deepEqual(staticRouteJavaScript, [], 'route-local output does not download client chunks on non-island routes');
  await staticRoutePage.close();

  const chunkFailurePage = await browser.newPage();
  const chunkFailureErrors = [];
  chunkFailurePage.on('console', (message) => {
    if (message.type() === 'error' && message.text().startsWith('[vjsRouter]')) chunkFailureErrors.push(message.text());
  });
  await chunkFailurePage.route(/\/assets\/status-[\w-]+\.js$/, (route) => route.abort());
  await chunkFailurePage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  await chunkFailurePage.waitForFunction(() => document.querySelector('[data-vjs-island="status"][data-vjs-hydration="failed"]'));
  await chunkFailurePage.waitForFunction(() => document.querySelectorAll('[data-vjs-island="counter"][data-vjs-hydration="started"]').length === 2);
  await chunkFailurePage.locator('[data-vjs-island="counter"]').first().getByRole('button', { name: 'Increment' }).click();
  assert.equal(await chunkFailurePage.locator('[data-testid="counter-value"]').first().textContent(), '1', 'a failed lazy component does not block sibling island types');
  assert.equal(chunkFailureErrors.length, 1, 'a failed component chunk is reported once for its isolated island');
  await chunkFailurePage.close();

  const isolatedPage = await browser.newPage();
  const isolatedErrors = [];
  isolatedPage.on('console', (message) => { if (message.type() === 'error') isolatedErrors.push(message.text()); });
  await isolatedPage.route(`${origin}${appUrl('/')}`, async (route) => {
    const document = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: document.replace('data-vjs-island="counter"', 'data-vjs-island="toString"') });
  });
  await isolatedPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  await isolatedPage.waitForFunction(() => document.querySelectorAll('[data-vjs-island="counter"][data-vjs-hydration="started"]').length === 1);
  assert.deepEqual(await isolatedPage.locator('[data-testid="counter-value"]').allTextContents(), ['0', '4']);
  assert.equal(await isolatedPage.locator('[data-vjs-island="toString"]').getAttribute('data-vjs-hydration'), 'failed');
  assert.equal(await isolatedPage.locator('[data-vjs-island="counter"]').first().getAttribute('data-vjs-hydration'), 'started', 'an invalid island must not prevent later valid islands from hydrating');
  assert.equal(isolatedErrors.length, 1, 'the invalid island failure is surfaced once and isolated to its wrapper');
  await isolatedPage.close();

  const invalidPropsPage = await browser.newPage();
  const invalidPropsErrors = [];
  invalidPropsPage.on('console', (message) => { if (message.type() === 'error') invalidPropsErrors.push(message.text()); });
  await invalidPropsPage.route(`${origin}${appUrl('/')}`, async (route) => {
    const document = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
    const invalidProps = document.replace('&quot;initialCount&quot;:0,&quot;label&quot;:&quot;Demo count&quot;', 'not-json');
    assert.notEqual(invalidProps, document, 'the fixture injects malformed serialized props');
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body: invalidProps });
  });
  await invalidPropsPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
  await invalidPropsPage.waitForFunction(() => document.querySelectorAll('[data-vjs-island="counter"][data-vjs-hydration="started"]').length === 1);
  assert.equal(await invalidPropsPage.locator('[data-vjs-island="counter"]').first().getAttribute('data-vjs-hydration'), 'failed');
  assert.equal(await invalidPropsPage.locator('[data-vjs-island="counter"]').nth(1).getAttribute('data-vjs-hydration'), 'started');
  assert.equal(await invalidPropsPage.locator('[data-testid="counter-value"]').first().textContent(), '0', 'invalid props leave the server-rendered baseline intact');
  assert.equal(invalidPropsErrors.length, 1, 'invalid JSON is reported without blocking the other island');
  await invalidPropsPage.close();

  if (process.env.VJS_TEST_RUNTIME !== 'preact') {
    const mismatchPage = await browser.newPage();
    const mismatchErrors = [];
    mismatchPage.on('console', (message) => { if (message.type() === 'error') mismatchErrors.push(message.text()); });
    await mismatchPage.route(`${origin}${appUrl('/')}`, async (route) => {
      const document = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
      const mismatched = document.replace('data-testid="counter-value">0</output>', 'data-testid="counter-value">99</output>');
      assert.notEqual(mismatched, document, 'the fixture injects a deterministic server/client markup mismatch');
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: mismatched });
    });
    await mismatchPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'load' });
    await mismatchPage.waitForFunction(() => document.querySelector('[data-vjs-island="counter"][data-vjs-hydration="recovered"]'));
    assert.deepEqual(await mismatchPage.locator('[data-testid="counter-value"]').allTextContents(), ['0', '4'], 'React recovers the mismatched island to its client state');
    assert.ok(mismatchErrors.some((message) => message.includes('recovered from a hydration mismatch')), 'recoverable mismatch is observable without hiding the static baseline');
    await mismatchPage.close();
  }

  if (basePath) {
    const outsideBaseResponse = await noJsContext.request.get(`${origin}/docs/`);
    assert.equal(outsideBaseResponse.status(), 404, 'the fixture adapter maps only the configured base prefix to this output tree');
  }

  const stylesheetResponse = await stylesheetResponsePromise;
  assert.equal(stylesheetResponse.status(), 200, 'the stylesheet is delivered to the browser');
  assert.equal(
    await stylesheetResponse.headerValue('cache-control'),
    'public, max-age=31536000, immutable',
    'content-hashed stylesheets can be cached immutably by this test adapter',
  );
  const fontResponse = await fontResponsePromise;
  assert.equal(fontResponse.status(), 200, 'the browser should fetch the CSS-referenced WOFF2 font');
  assert.equal(await fontResponse.headerValue('content-type'), 'font/woff2');
  assert.equal(await fontResponse.headerValue('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(
    await noJsPage.evaluate(() => document.fonts.check('400 16px "IBM Plex Sans Variable"')),
    true,
    'the CSS font face should be available after loading with JavaScript disabled',
  );

  const manifest = JSON.parse(await readFile(path.join(outputDirectory, '.vite', 'manifest.json'), 'utf8'));
  const imageFile = manifest['src/assets/route-mark.svg']?.file;
  assert.match(imageFile ?? '', /^assets\/route-mark-.+\.svg$/, 'the CSS-referenced SVG should be emitted with a content hash');
  const imageResponse = await noJsContext.request.get(`${origin}${appUrl(`/${imageFile}`)}`);
  assert.equal(imageResponse.status(), 200, 'the browser context should be able to fetch the CSS-referenced hashed SVG');
  assert.match(imageResponse.headers()['content-type'] ?? '', /^image\/svg\+xml/);
  assert.equal(imageResponse.headers()['cache-control'], 'public, max-age=31536000, immutable');
  const faviconResponse = await noJsContext.request.get(`${origin}${appUrl('/favicon.svg')}`);
  assert.equal(faviconResponse.status(), 200, 'the public favicon is copied to the build root');
  assert.match(faviconResponse.headers()['content-type'] ?? '', /^image\/svg\+xml/);
  assert.equal(faviconResponse.headers()['cache-control'], 'no-cache', 'the unhashed public URL is revalidated');

  const missingAsset = await noJsContext.request.get(`${origin}${appUrl('/assets/route-mark-not-a-real-hash.svg')}`);
  assert.equal(missingAsset.status(), 404, 'a missing asset stays a real 404 instead of falling through to a page');
  assert.match(missingAsset.headers()['content-type'] ?? '', /^text\/html/);
  assert.equal(missingAsset.headers()['cache-control'], 'no-cache');

  const missingResponse = await noJsPage.goto(`${origin}${appUrl('/docs/not-generated/')}`, { waitUntil: 'load' });
  assert.equal(missingResponse?.status(), 404, 'a valid dynamic pattern without a generated static output must return 404');
  assert.equal(await noJsPage.title(), 'Page not found | vjsRouter');
  assert.equal(await noJsPage.locator('h1').textContent(), 'This page isn’t here.');
  assert.match(await missingResponse?.headerValue('content-type') ?? '', /^text\/html/);
  assert.equal(
    (await noJsPage.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)),
    'rgb(243, 242, 233)',
    'the 404 document should use the normal render-blocking stylesheet',
  );
  const missingHead = await noJsContext.request.head(`${origin}${appUrl('/docs/not-generated/')}`);
  assert.equal(missingHead.status(), 404, 'HEAD requests retain the same 404 status');
  assert.equal((await missingHead.body()).byteLength, 0, 'HEAD responses do not include the 404 document body');

  const paintPage = await browser.newPage();
  let signalCssRequest;
  const cssRequested = new Promise((resolve) => { signalCssRequest = resolve; });
  let releaseCss;
  const cssBarrier = new Promise((resolve) => { releaseCss = resolve; });
  await paintPage.route(/\.css(?:\?.*)?$/, async (route) => {
    signalCssRequest();
    await cssBarrier;
    await route.continue();
  });

  try {
    const navigation = paintPage.goto(`${origin}${appUrl('/')}`, { waitUntil: 'commit' });
    await cssRequested;
    await new Promise((resolve) => setTimeout(resolve, 250));
    const earlyPaints = await paintPage.evaluate(() => performance.getEntriesByName('first-contentful-paint').length);
    assert.equal(earlyPaints, 0, 'browser must not paint document content while its render-blocking stylesheet is delayed');

    releaseCss();
    const response = await navigation;
    assert.equal(response?.status(), 200);
    await paintPage.waitForLoadState('load');
    await paintPage.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
    const timing = await paintPage.evaluate(() => {
      const paint = performance.getEntriesByName('first-contentful-paint')[0];
      const sheet = performance.getEntriesByType('resource').find((entry) => entry.name.endsWith('.css'));
      return { firstContentfulPaint: paint?.startTime ?? 0, stylesheetResponseEnd: sheet?.responseEnd ?? 0 };
    });
    assert.ok(timing.stylesheetResponseEnd > 0, 'the authored stylesheet should have completed loading');
    assert.ok(
      timing.firstContentfulPaint >= timing.stylesheetResponseEnd,
      `first contentful paint (${timing.firstContentfulPaint}ms) must not precede CSS (${timing.stylesheetResponseEnd}ms)`,
    );
  } finally {
    releaseCss();
    await paintPage.close();
  }
});
