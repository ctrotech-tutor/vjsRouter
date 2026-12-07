import assert from 'node:assert/strict';
import test from 'node:test';
import { rewriteCssUrls, rewriteHtmlUrls } from '../lib/html/urls.js';

const basePath = '/manual/';

test('rewrites every supported root-relative HTML URL attribute and preserves attribute syntax', () => {
  const source = `<!doctype html>
<html manifest="/site.appcache">
<body background='/images/page.jpg'>
  <base href="/">
  <a HREF='/about/?from=nav#top'>About</a>
  <img src=/images/photo.jpg>
  <form action="/submit"><button formaction='/submit-alternate'>Send</button></form>
  <blockquote cite="/references/quote"><p>Quote</p></blockquote>
  <object data='/downloads/report.pdf'></object>
  <video poster="/images/poster.jpg"></video>
  <svg xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href='/icons.svg#home'></use></svg>
</body>
</html>`;

  const rewritten = rewriteHtmlUrls(source, basePath);
  for (const expected of [
    'manifest="/manual/site.appcache"',
    "background='/manual/images/page.jpg'",
    'href="/manual/"',
    "HREF='/manual/about/?from=nav#top'",
    'src=/manual/images/photo.jpg',
    'action="/manual/submit"',
    "formaction='/manual/submit-alternate'",
    'cite="/manual/references/quote"',
    "data='/manual/downloads/report.pdf'",
    'poster="/manual/images/poster.jpg"',
    "xlink:href='/manual/icons.svg#home'",
  ]) {
    assert.ok(rewritten.includes(expected), `Expected rewritten HTML to contain ${expected}.`);
  }
  assert.equal((rewritten.match(/\/manual\/manual\//g) ?? []).length, 0);
  assert.match(rewritten, /<blockquote cite="\/manual\/references\/quote"><p>Quote<\/p><\/blockquote>/);
});

test('preserves relative, fragment, external, data, and already-prefixed URLs without prefix collisions', () => {
  const source = `<div>
  <a href="about/">relative</a>
  <a href="#section">fragment</a>
  <a href="?search=term">query-only</a>
  <a href="https://example.test/page">absolute</a>
  <a href="//cdn.example.test/site.css">protocol-relative</a>
  <a href="/manual/already-prefixed">already prefixed</a>
  <a href="/manual?x=1&amp;y=2">exact prefix</a>
  <a href="/manualish/not-the-prefix">prefix boundary</a>
  <img src="data:image/svg+xml,%3Csvg">
</div>`;

  const rewritten = rewriteHtmlUrls(source, basePath);
  for (const expected of [
    'href="about/"',
    'href="#section"',
    'href="?search=term"',
    'href="https://example.test/page"',
    'href="//cdn.example.test/site.css"',
    'href="/manual/already-prefixed"',
    'href="/manual/?x=1&amp;y=2"',
    'href="/manual/manualish/not-the-prefix"',
    'src="data:image/svg+xml,%3Csvg"',
  ]) {
    assert.ok(rewritten.includes(expected), `Expected unchanged or correctly prefixed URL ${expected}.`);
  }
  assert.doesNotMatch(rewritten, /\/manual\/manual\/already-prefixed/);
});

test('rewrites srcset and imagesrcset candidates independently, including data and external URLs', () => {
  const source = `<picture>
  <source srcset="/images/no-descriptor.jpg, /images/small.jpg 1x, /images/large.jpg 2x, /manual/current.jpg 3x, /manualish/not-prefixed.jpg 4x, //cdn.example.test/remote.jpg 5x, data:image/svg+xml,%3Csvg 6x">
  <img src="/images/photo.jpg" srcset="/images/photo-small.jpg 400w, /images/photo-large.jpg 1200w">
  <link rel="preload" as="image" imagesrcset='/images/hero-small.jpg 1x, /images/hero-large.jpg 2x'>
</picture>`;

  const rewritten = rewriteHtmlUrls(source, basePath);
  assert.match(rewritten, /srcset="\/manual\/images\/no-descriptor\.jpg, \/manual\/images\/small\.jpg 1x, \/manual\/images\/large\.jpg 2x/);
  assert.match(rewritten, /\/manual\/current\.jpg 3x, \/manual\/manualish\/not-prefixed\.jpg 4x, \/\/cdn\.example\.test\/remote\.jpg 5x, data:image\/svg\+xml,%3Csvg 6x/);
  assert.match(rewritten, /srcset="\/manual\/images\/photo-small\.jpg 400w, \/manual\/images\/photo-large\.jpg 1200w"/);
  assert.match(rewritten, /imagesrcset='\/manual\/images\/hero-small\.jpg 1x, \/manual\/images\/hero-large\.jpg 2x'/);
});

test('rewrites CSS URLs in declarations, nested functions, imports, style attributes, and style elements', () => {
  const css = `/* Keep url(/comments/untouched.png) in comments. */
@import "/css/base.css" screen;
@import url('/css/theme.css') layer(theme);
@import URL(/css/uppercase-import.css);
@IMPORT url('/css/uppercase-rule.css');
@import url(/manual/already-prefixed.css);
@font-face { src: url(/fonts/site.woff2) format("woff2"), url("//cdn.example.test/site.woff2"); }
.hero { background: image-set(url('/images/hero-small.webp') 1x, URL(/images/hero-large.webp) 2x); }
.icon { --asset: url("/icons/symbols.svg#home"); mask: url(data:image/svg+xml,%3Csvg); }
.text::before { content: "url(/strings/are-not-urls.png)"; }
`;
  const rewritten = rewriteCssUrls(css, basePath);
  assert.match(rewritten, /@import "\/manual\/css\/base\.css" screen;/);
  assert.match(rewritten, /@import url\('\/manual\/css\/theme\.css'\) layer\(theme\);/);
  assert.match(rewritten, /@import URL\(\/manual\/css\/uppercase-import\.css\);/);
  assert.match(rewritten, /@IMPORT url\('\/manual\/css\/uppercase-rule\.css'\);/);
  assert.match(rewritten, /@import url\(\/manual\/already-prefixed\.css\);/);
  assert.match(rewritten, /url\(\/manual\/fonts\/site\.woff2\)/);
  assert.match(rewritten, /url\("\/\/cdn\.example\.test\/site\.woff2"\)/);
  assert.match(rewritten, /url\('\/manual\/images\/hero-small\.webp'\)/);
  assert.match(rewritten, /URL\(\/manual\/images\/hero-large\.webp\)/);
  assert.match(rewritten, /--asset: url\("\/manual\/icons\/symbols\.svg#home"\)/);
  assert.match(rewritten, /mask: url\(data:image\/svg\+xml,%3Csvg\)/);
  assert.match(rewritten, /content: "url\(\/strings\/are-not-urls\.png\)"/);
  assert.match(rewritten, /Keep url\(\/comments\/untouched\.png\) in comments/);
});

test('rewrites CSS in HTML style contexts but leaves script strings, srcdoc, meta refresh, and text alone', () => {
  const source = `<!doctype html><html><head>
<style>
  .hero { background-image: url("/images/in-style-block.jpg"); }
  /* url(/images/comment.jpg) is only a comment */
</style>
<meta http-equiv="refresh" content="0; url=/refresh-target/">
</head><body>
<div style='background: url(/images/in-style-attribute.jpg)'></div>
<template><img src="/images/in-template.jpg"><div style="mask: url('/images/template-mask.svg')"></div></template>
<script>const assetPath = "/scripts/runtime-only.js";</script>
<iframe srcdoc="&lt;img src=&quot;/embedded/only.html&quot;&gt;"></iframe>
<p>The text href="/not-an-attribute" is unchanged.</p>
</body></html>`;

  const rewritten = rewriteHtmlUrls(source, basePath);
  assert.match(rewritten, /url\("\/manual\/images\/in-style-block\.jpg"\)/);
  assert.match(rewritten, /url\(\/images\/comment\.jpg\)/);
  assert.match(rewritten, /content="0; url=\/refresh-target\/"/);
  assert.match(rewritten, /style='background: url\(\/manual\/images\/in-style-attribute\.jpg\)'/);
  assert.match(rewritten, /src="\/manual\/images\/in-template\.jpg"/);
  assert.match(rewritten, /url\('\/manual\/images\/template-mask\.svg'\)/);
  assert.match(rewritten, /const assetPath = "\/scripts\/runtime-only\.js"/);
  assert.match(rewritten, /srcdoc="&lt;img src=&quot;\/embedded\/only\.html&quot;&gt;"/);
  assert.match(rewritten, /The text href="\/not-an-attribute" is unchanged/);
});

test('preserves source exactly at the root base path and reports malformed CSS at non-root paths', () => {
  const malformed = '<!doctype html><p data="/asset"><style>.broken { background: url("/image.png")</style></p>';
  assert.equal(rewriteHtmlUrls(malformed, '/'), malformed);
  assert.equal(rewriteCssUrls('a { color: red; /* incomplete', '/'), 'a { color: red; /* incomplete');
  assert.throws(
    () => rewriteCssUrls('a { background: url("/image.png")', basePath),
    /Could not process CSS for base path \/manual\//,
  );
});
