import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { composeLayout } from '../lib/html/compose.js';
import { composeBrowserLayout, startBrowserRuntime } from '../lib/browser/runtime.js';

const layout = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Site shell</title>
  <link rel="stylesheet" href="/assets/site.css">
  <!-- vjs:head -->
</head>
<body>
  <header><a href="/">Shared header</a></header>
  <main><!-- vjs:content --></main>
  <footer>Shared footer</footer>
</body>
</html>`;

const page = `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>About page</title>
  <meta name="description" content="Page-specific description">
</head>
<body>
  <h1>About</h1>
  <a id="next" href="/notes/">Notes</a>
</body>
</html>`;

function makeDocument(source = page, url = 'https://site.test/about/') {
  const window = new Window({ url });
  window.document.write(source);
  const runtimeScript = window.document.createElement('script');
  runtimeScript.type = 'module';
  runtimeScript.setAttribute('data-vjsrouter-layout', '/_layout.html');
  window.document.head.append(runtimeScript);
  return { window, document: window.document, runtimeScript };
}

function layoutResponse(source, status = 200, url = '') {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 404 ? 'Not Found' : 'OK',
    url,
    text: async () => source,
  };
}

test('browser mode composes the shared shell while preserving page DOM and native links', async () => {
  const { window, document } = makeDocument();
  const pageBody = document.body;
  const pageHtml = document.documentElement;
  const pageHead = document.head;
  const link = document.querySelector('#next');
  let clicks = 0;
  link?.addEventListener('click', (event) => {
    event.preventDefault();
    clicks += 1;
  });

  const composed = await startBrowserRuntime(document, {
    fetcher: async (input, init) => {
      assert.equal(String(input), 'https://site.test/_layout.html');
      assert.equal(init?.credentials, 'same-origin');
      return layoutResponse(layout);
    },
    warn: (message) => assert.fail(`Unexpected warning: ${message}`),
  });

  assert.equal(composed, true);
  assert.equal(document.body, pageBody);
  assert.equal(document.head, pageHead);
  assert.equal(document.documentElement, pageHtml);
  assert.equal(document.documentElement.getAttribute('lang'), 'fr');
  assert.equal(document.title, 'About page');
  assert.equal(document.querySelectorAll('meta[charset]').length, 1);
  assert.equal(document.querySelectorAll('meta[name="viewport"]').length, 1);
  assert.equal(document.querySelector('meta[name="description"]')?.getAttribute('content'), 'Page-specific description');
  assert.equal(document.querySelector('link[rel="stylesheet"]')?.getAttribute('href'), '/assets/site.css');
  assert.equal(document.querySelector('header')?.textContent?.trim(), 'Shared header');
  assert.equal(document.querySelector('footer')?.textContent?.trim(), 'Shared footer');
  assert.equal(document.querySelector('main h1')?.textContent, 'About');
  assert.equal(document.querySelector('script[data-vjsrouter-layout]'), null);
  assert.equal(document.querySelector('a#next')?.getAttribute('href'), '/notes/');
  document.querySelector('a#next')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(clicks, 1, 'page event listeners survive composition');
});

test('browser composition matches the CLI composer for supported document semantics', () => {
  const { window, document, runtimeScript } = makeDocument();
  const cliOutput = composeLayout(layout, page);
  const expected = new window.DOMParser().parseFromString(cliOutput, 'text/html');

  composeBrowserLayout(document, layout, runtimeScript);

  assert.equal(document.documentElement.getAttribute('lang'), expected.documentElement.getAttribute('lang'));
  assert.equal(document.title, expected.title);
  assert.equal(document.head.querySelector('meta[name="description"]')?.getAttribute('content'), expected.head.querySelector('meta[name="description"]')?.getAttribute('content'));
  assert.deepEqual(
    Array.from(document.head.querySelectorAll('meta, link')).map((element) => element.outerHTML),
    Array.from(expected.head.querySelectorAll('meta, link')).map((element) => element.outerHTML),
  );
  assert.equal(document.body.innerHTML, expected.body.innerHTML);
  window.happyDOM.abort();
});

test('browser mode does nothing when no layout script is configured', async () => {
  const { window, document } = makeDocument();
  document.querySelector('script[data-vjsrouter-layout]')?.remove();
  const before = document.documentElement.outerHTML;
  let fetchCalls = 0;
  const result = await startBrowserRuntime(document, {
    fetcher: async () => { fetchCalls += 1; return layoutResponse(layout); },
    warn: (message) => assert.fail(`Unexpected warning: ${message}`),
  });
  assert.equal(result, false);
  assert.equal(fetchCalls, 0);
  assert.equal(document.documentElement.outerHTML, before);
  window.happyDOM.abort();
});

test('layout failures leave the original page content in place', async () => {
  for (const [name, badLayout] of [
    ['missing slot', layout.replace('<!-- vjs:content -->', '<div></div>')],
    ['duplicate slot', layout.replace('<!-- vjs:content -->', '<!-- vjs:content --><!-- vjs:content -->')],
    ['unknown marker', layout.replace('<!-- vjs:content -->', '<!-- vjs:content --><!-- vjs:footer -->')],
    ['executable script', layout.replace('</head>', '<script>window.ran = true;</script></head>')],
    ['conflicting viewport', layout.replace('width=device-width, initial-scale=1', 'width=device-width, initial-scale=2')],
  ]) {
    const { window, document } = makeDocument();
    const beforeBody = document.body.innerHTML;
    const warnings = [];
    const result = await startBrowserRuntime(document, {
      fetcher: async () => layoutResponse(badLayout),
      warn: (message) => warnings.push(message),
    });
    assert.equal(result, false, name);
    assert.equal(document.body.innerHTML, beforeBody, name);
    assert.equal(document.querySelector('h1')?.textContent, 'About', name);
    assert.equal(warnings.length, 1, name);
    window.happyDOM.abort();
  }
});

test('browser mode rejects cross-origin layouts without fetching them', async () => {
  const { window, document, runtimeScript } = makeDocument();
  runtimeScript.setAttribute('data-vjsrouter-layout', 'https://other.test/_layout.html');
  let fetchCalls = 0;
  const warnings = [];
  const result = await startBrowserRuntime(document, {
    fetcher: async () => { fetchCalls += 1; return layoutResponse(layout); },
    warn: (message) => warnings.push(message),
  });
  assert.equal(result, false);
  assert.equal(fetchCalls, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /same-origin/);
  assert.equal(document.querySelector('h1')?.textContent, 'About');
  window.happyDOM.abort();
});

test('browser mode rejects same-origin layout URLs that redirect across origins', async () => {
  const { window, document } = makeDocument();
  const warnings = [];
  let textReads = 0;
  const result = await startBrowserRuntime(document, {
    fetcher: async () => ({
      ...layoutResponse(layout, 200, 'https://other.test/_layout.html'),
      text: async () => { textReads += 1; return layout; },
    }),
    warn: (message) => warnings.push(message),
  });
  assert.equal(result, false);
  assert.equal(textReads, 0);
  assert.equal(document.querySelector('h1')?.textContent, 'About');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /redirected to a different origin/);
  window.happyDOM.abort();
});

test('browser mode reports network and HTTP failures without blanking the page', async () => {
  for (const fetcher of [
    async () => { throw new Error('offline'); },
    async () => layoutResponse('Not found', 404),
  ]) {
    const { window, document } = makeDocument();
    const warnings = [];
    const result = await startBrowserRuntime(document, {
      fetcher,
      warn: (message) => warnings.push(message),
    });
    assert.equal(result, false);
    assert.equal(document.querySelector('h1')?.textContent, 'About');
    assert.equal(warnings.length, 1);
    window.happyDOM.abort();
  }
});

test('browser mode rejects executable scripts in the shared layout without changing the page', async () => {
  const { window, document } = makeDocument();
  const originalBody = document.body.innerHTML;
  const warnings = [];
  const layoutWithScript = layout.replace('</head>', '<template><script src="/assets/layout.js"></script></template></head>');
  const result = await startBrowserRuntime(document, {
    fetcher: async () => layoutResponse(layoutWithScript),
    warn: (message) => warnings.push(message),
  });
  assert.equal(result, false);
  assert.equal(document.body.innerHTML, originalBody);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Executable scripts in a browser-mode layout are not supported/);
  window.happyDOM.abort();
});

test('configured browser script must be a direct child of head or body', () => {
  const { window, document, runtimeScript } = makeDocument();
  const wrapper = document.createElement('div');
  document.head.append(wrapper);
  wrapper.append(runtimeScript);
  assert.throws(
    () => composeBrowserLayout(document, layout, runtimeScript),
    /directly inside <head> or <body>/,
  );
  window.happyDOM.abort();
});

test('browser mode preserves JSON-LD data blocks in the shared layout', () => {
  const { window, document } = makeDocument();
  const layoutWithJsonLd = layout.replace(
    '</head>',
    '<script type="application/ld+json">{"@context":"https://schema.org"}</script></head>',
  );
  const result = composeBrowserLayout(document, layoutWithJsonLd, document.querySelector('script[data-vjsrouter-layout]'));
  assert.equal(result, undefined);
  assert.equal(document.querySelector('script[type="application/ld+json"]')?.textContent, '{"@context":"https://schema.org"}');
  window.happyDOM.abort();
});

test('direct composition rejects malformed layouts before moving live nodes', () => {
  const { window, document, runtimeScript } = makeDocument();
  const originalBody = document.body.innerHTML;
  assert.throws(() => composeBrowserLayout(document, '<!doctype html><html><head><title>Bad</title></head><body></body></html>', runtimeScript), /vjs:head/);
  assert.equal(document.body.innerHTML, originalBody);
  window.happyDOM.abort();
});
