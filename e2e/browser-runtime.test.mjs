import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const browserTypes = { chromium, firefox, webkit };
const browserName = process.env.VJSROUTER_TEST_BROWSER ?? 'chromium';
const browserType = browserTypes[browserName];
if (!browserType) throw new Error(`Unsupported VJSROUTER_TEST_BROWSER: ${browserName}`);

const layout = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Shared shell</title>
  <link rel="stylesheet" href="/assets/shell.css">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite"}</script>
  <!-- vjs:head -->
</head>
<body>
  <header>Shared header</header>
  <main><!-- vjs:content --></main>
  <footer>Shared footer</footer>
</body>
</html>`;

const malformedLayout = `<!doctype html><html><head><title>Broken</title></head><body><!-- vjs:content --></body></html>`;
const executableScriptLayout = layout.replace('</head>', '<script src="/assets/layout-script.js"></script></head>');
const nextPage = `<!doctype html><html><head><title>Native route</title></head><body><h1 data-route="next">The next document</h1></body></html>`;

function pageDocument(layoutUrl = '/_layout.html') {
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>About page</title>
  <meta name="description" content="Page-specific description">
</head>
<body>
  <h1>Original page content</h1>
  <button id="page-button" type="button">Click me</button>
  <a id="native-link" href="/next/">Next page</a>
  <script>
    window.pageClickCount = 0;
    document.querySelector('#page-button').addEventListener('click', () => window.pageClickCount++);
  </script>
  <script type="module" src="/lib/browser/runtime.js" data-vjsrouter-layout="${layoutUrl}"></script>
</body>
</html>`;
}

async function createFixtureServer() {
  const runtimeSource = await readFile(path.join(repositoryRoot, 'lib/browser/runtime.js'), 'utf8');
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/_layout.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(layout);
    } else if (pathname === '/malformed-layout.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(malformedLayout);
    } else if (pathname === '/missing-layout.html') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('missing');
    } else if (pathname === '/script-layout.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(executableScriptLayout);
    } else if (pathname === '/assets/layout-script.js') {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      response.end('window.layoutScriptRan = true;');
    } else if (pathname === '/assets/shell.css') {
      response.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      response.end('header { color: rgb(1, 2, 3); }');
    } else if (pathname === '/lib/browser/runtime.js') {
      response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      response.end(runtimeSource);
    } else if (pathname === '/next/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(nextPage);
    } else if (pathname === '/' || pathname === '/nested/' || pathname === '/missing-layout/' || pathname === '/malformed-layout/' || pathname === '/script-layout/') {
      const layoutUrl = pathname === '/missing-layout/'
        ? '/missing-layout.html'
        : pathname === '/malformed-layout/'
          ? '/malformed-layout.html'
          : pathname === '/script-layout/'
            ? '/script-layout.html'
            : '/_layout.html';
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(pageDocument(layoutUrl));
    } else {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not determine the fixture server port.');
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test(`browser layout runtime works in real ${browserName}`, { timeout: 60_000 }, async (t) => {
  const fixture = await createFixtureServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    await fixture.close();
  });
  browser = await browserType.launch({ headless: true });

  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${fixture.origin}/`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('header')?.textContent === 'Shared header');

  assert.equal(await page.title(), 'About page');
  assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
  assert.equal(await page.locator('meta[name="description"]').getAttribute('content'), 'Page-specific description');
  assert.equal(await page.locator('meta[charset]').count(), 1);
  assert.equal(await page.locator('meta[name="viewport"]').count(), 1);
  assert.equal(await page.locator('main h1').textContent(), 'Original page content');
  assert.equal(await page.locator('header').evaluate((element) => getComputedStyle(element).color), 'rgb(1, 2, 3)');
  assert.equal(await page.locator('script[type="application/ld+json"]').evaluate((element) => JSON.parse(element.textContent)['@type']), 'WebSite');
  assert.equal(await page.locator('[data-vjsrouter-layout]').count(), 0);
  assert.equal(await page.evaluate(() => window.pageClickCount), 0);
  await page.locator('#page-button').click();
  assert.equal(await page.evaluate(() => window.pageClickCount), 1, 'listeners on live page nodes survive composition');
  assert.deepEqual(pageErrors, []);

  const nested = await browser.newPage();
  await nested.goto(`${fixture.origin}/nested/`, { waitUntil: 'networkidle' });
  await nested.waitForFunction(() => document.querySelector('header')?.textContent === 'Shared header');
  assert.equal(await nested.locator('main h1').textContent(), 'Original page content');
  assert.equal(await nested.locator('header').evaluate((element) => getComputedStyle(element).color), 'rgb(1, 2, 3)', 'root-relative layout assets resolve from nested routes');

  for (const [route, expectedWarning] of [
    ['/missing-layout/', /Could not fetch layout/],
    ['/malformed-layout/', /vjs:head/],
    ['/script-layout/', /Executable scripts in a browser-mode layout are not supported/],
  ]) {
    const fallback = await browser.newPage();
    const warnings = [];
    fallback.on('console', (message) => {
      if (message.type() === 'warning' && message.text().includes('[vjsRouter]')) warnings.push(message.text());
    });
    await fallback.goto(`${fixture.origin}${route}`, { waitUntil: 'networkidle' });
    assert.equal(await fallback.locator('h1').textContent(), 'Original page content');
    assert.equal(await fallback.evaluate(() => window.layoutScriptRan), undefined);
    assert.ok(warnings.some((message) => expectedWarning.test(message)), `expected a vjsRouter warning for ${route}`);
    await fallback.close();
  }

  const noScriptContext = await browser.newContext({ javaScriptEnabled: false });
  const noScript = await noScriptContext.newPage();
  await noScript.goto(`${fixture.origin}/`, { waitUntil: 'load' });
  assert.equal(await noScript.locator('h1').textContent(), 'Original page content');
  assert.equal(await noScript.locator('header').count(), 0, 'the standalone page remains usable without JavaScript');
  await noScriptContext.close();

  const navigation = await browser.newPage();
  await navigation.goto(`${fixture.origin}/`, { waitUntil: 'networkidle' });
  await Promise.all([
    navigation.waitForURL(`${fixture.origin}/next/`),
    navigation.locator('#native-link').click(),
  ]);
  assert.equal(await navigation.locator('[data-route="next"]').textContent(), 'The next document', 'ordinary links perform a full document navigation');
});
