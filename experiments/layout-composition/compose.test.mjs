import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parse } from 'parse5';
import { composeLayout } from './compose.mjs';

const [layout, page] = await Promise.all([
  readFile(new URL('./examples/_layout.html', import.meta.url), 'utf8'),
  readFile(new URL('./examples/about.html', import.meta.url), 'utf8'),
]);

function findAll(node, predicate, matches = []) {
  if (predicate(node)) matches.push(node);
  for (const child of node.childNodes ?? []) findAll(child, predicate, matches);
  return matches;
}

function textContent(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(textContent).join('');
}

test('composes page head and body into the layout', () => {
  const output = composeLayout(layout, page);
  const document = parse(output);
  const titles = findAll(document, (node) => node.tagName === 'title');
  const descriptions = findAll(document, (node) =>
    node.tagName === 'meta' && node.attrs?.some((attr) =>
      attr.name === 'name' && attr.value === 'description'));
  const headings = findAll(document, (node) => node.tagName === 'h1');
  const header = findAll(document, (node) => node.tagName === 'header');

  assert.equal(titles.length, 1);
  assert.equal(textContent(titles[0]), 'About | Example site');
  assert.equal(descriptions.length, 1);
  assert.equal(textContent(headings[0]), 'About this site');
  assert.equal(header.length, 1);
  assert.match(output, /href="\/assets\/site\.css"/);
  assert.doesNotMatch(output, /vjs:(head|content)/);
});

test('uses the layout title when a page has no title', () => {
  const pageWithoutTitle = page.replace('<title>About | Example site</title>', '');
  const document = parse(composeLayout(layout, pageWithoutTitle));
  const titles = findAll(document, (node) => node.tagName === 'title');
  assert.equal(titles.length, 1);
  assert.equal(textContent(titles[0]), 'Example site');
});

test('rejects missing, duplicate, or misplaced slots', () => {
  assert.throws(() => composeLayout(layout.replace('<!-- vjs:head -->', ''), page), /vjs:head/);
  assert.throws(() => composeLayout(layout.replace('<!-- vjs:head -->', '<!-- vjs:head --><!-- vjs:head -->'), page), /found 2/);
  const misplacedContent = layout
    .replace('<!-- vjs:content -->', '')
    .replace('</head>', '<!-- vjs:content --></head>');
  assert.throws(() => composeLayout(misplacedContent, page), /inside <body>/);
});

test('rejects an unknown vjs marker instead of leaving it in output', () => {
  const layoutWithTypo = layout.replace('<!-- vjs:head -->', '<!-- vjs:hed -->\n    <!-- vjs:head -->');
  assert.throws(() => composeLayout(layoutWithTypo, page), /Unknown layout marker/);
});

test('deduplicates matching document-level metadata', () => {
  const layoutWithViewport = layout.replace(
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
  );
  const pageWithDocumentMeta = page.replace(
    '<head>',
    '<head>\n    <meta charset="utf-8">\n    <meta name="viewport" content="width=device-width, initial-scale=1">',
  );
  const document = parse(composeLayout(layoutWithViewport, pageWithDocumentMeta));
  const charset = findAll(document, (node) => node.tagName === 'meta' && node.attrs?.some((attr) => attr.name === 'charset'));
  const viewport = findAll(document, (node) => node.tagName === 'meta' && node.attrs?.some((attr) => attr.name === 'name' && attr.value === 'viewport'));
  assert.equal(charset.length, 1);
  assert.equal(viewport.length, 1);
});

test('rejects conflicting or repeated document-level metadata', () => {
  const conflictingViewport = page.replace(
    '<head>',
    '<head>\n    <meta name="viewport" content="width=device-width, initial-scale=2">',
  );
  assert.throws(() => composeLayout(layout, conflictingViewport), /conflicting <meta viewport>/);

  const duplicateCharset = page.replace(
    '<head>',
    '<head>\n    <meta charset="utf-8">\n    <meta charset="utf-8">',
  );
  assert.throws(() => composeLayout(layout, duplicateCharset), /duplicate matching <meta> elements/);
});

test('uses the page language when it differs from the layout language', () => {
  const pageWithLanguage = page.replace('<html lang="en">', '<html lang="fr">');
  const document = parse(composeLayout(layout, pageWithLanguage));
  const html = findAll(document, (node) => node.tagName === 'html')[0];
  assert.equal(html.attrs.find((attr) => attr.name === 'lang')?.value, 'fr');
});

test('requires full HTML documents and one final title', () => {
  assert.throws(() => composeLayout(layout, '<h1>Fragment only</h1>'), /complete HTML document/);

  const pageWithoutTitle = page.replace('<title>About | Example site</title>', '');
  const layoutWithoutTitle = layout.replace('<title>Example site</title>', '');
  assert.throws(() => composeLayout(layoutWithoutTitle, pageWithoutTitle), /exactly one <title>/);
});

test('preserves meaningful HTML in scripts, styles, SVG, noscript, comments, and Unicode', () => {
  const richPage = page
    .replace('</head>', '<style>body { color: rgb(1, 2, 3); }</style></head>')
    .replace('</body>', '<!-- keep this note -->\n<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle></svg>\n<script>if (1 < 2) window.ready = true;</script>\n<noscript><p>JavaScript is optional.</p></noscript>\n<p>こんにちは, café &amp; tea</p></body>');
  const output = composeLayout(layout, richPage);
  const document = parse(output);

  assert.match(output, /if \(1 < 2\) window\.ready = true;/);
  assert.match(output, /<!-- keep this note -->/);
  assert.match(output, /<style>body \{ color: rgb\(1, 2, 3\); \}<\/style>/);
  assert.match(output, /こんにちは, café &amp; tea/);
  assert.equal(findAll(document, (node) => node.tagName === 'svg').length, 1);
  assert.equal(findAll(document, (node) => node.tagName === 'noscript').length, 1);
});

test('rejects more than one page or layout title', () => {
  const twoPageTitles = page.replace('</head>', '<title>Second title</title></head>');
  assert.throws(() => composeLayout(layout, twoPageTitles), /at most one <title>/);
});
