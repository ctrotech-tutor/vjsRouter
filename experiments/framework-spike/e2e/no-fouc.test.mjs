import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { closeStaticServer, createStaticServer } from '../scripts/framework/static-server.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'dist');

test('initial documents are styled without JavaScript and never paint before delayed CSS', { timeout: 30_000 }, async (t) => {
  const { server, origin } = await createStaticServer(outputDirectory);
  t.after(() => closeStaticServer(server));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());

  const noJsContext = await browser.newContext({ javaScriptEnabled: false });
  t.after(() => noJsContext.close());
  const noJsPage = await noJsContext.newPage();
  for (const route of ['/', '/docs/', '/docs/layouts/', '/docs/typescript/', '/reference/routing/safety/']) {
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
  const missingResponse = await noJsPage.goto(`${origin}/not-a-generated-route/`, { waitUntil: 'load' });
  assert.equal(missingResponse?.status(), 404, 'the test-only static server uses 404.html for misses and returns the intended status');
  assert.equal(await noJsPage.locator('h1').textContent(), 'This page is not here.');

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
