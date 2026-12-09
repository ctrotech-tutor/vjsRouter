import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'dist');
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
]);

function createStaticServer() {
  const server = createServer(async (request, response) => {
    try {
      const rawPath = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
      const decodedPath = decodeURIComponent(rawPath);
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
      let info;
      try {
        info = await stat(target);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          response.writeHead(404).end('Not found');
          return;
        }
        throw error;
      }
      const file = info.isDirectory() ? path.join(target, 'index.html') : target;
      const fileInfo = info.isDirectory() ? await stat(file).catch(() => null) : info;
      if (!fileInfo?.isFile()) {
        response.writeHead(404).end('Not found');
        return;
      }
      response.writeHead(200, {
        'content-type': contentTypes.get(path.extname(file)) ?? 'application/octet-stream',
        'content-length': fileInfo.size,
        'x-content-type-options': 'nosniff',
      });
      createReadStream(file).pipe(response);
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
  for (const route of [
    '/',
    '/docs/',
    '/docs/layouts/',
    '/docs/typescript/',
    '/docs/reference/',
    '/docs/reference/route-graph/',
    '/docs/reference/static-output/',
  ]) {
    const response = await noJsPage.goto(`${origin}${route}`, { waitUntil: 'load' });
    assert.equal(response?.status(), 200, `direct URL ${route} should load`);
    assert.equal(await noJsPage.locator('h1').count(), 1, `${route} should contain semantic page content without JavaScript`);
    const style = await noJsPage.evaluate(() => ({
      heading: getComputedStyle(document.querySelector('h1')).fontSize,
      background: getComputedStyle(document.documentElement).backgroundColor,
    }));
    assert.ok(Number.parseFloat(style.heading) > 40, `${route} should use the authored CSS (got ${style.heading})`);
    assert.equal(style.background, 'rgb(243, 242, 233)', `${route} should apply the authored background color`);
  }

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
    const navigation = paintPage.goto(`${origin}/`, { waitUntil: 'commit' });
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
