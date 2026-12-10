import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, process.env.VJS_TEST_OUTPUT_DIR ?? 'dist');

async function htmlAt(...segments) {
  return readFile(path.join(outputDirectory, ...segments, 'index.html'), 'utf8');
}

async function fileAt(...segments) {
  return readFile(path.join(outputDirectory, ...segments), 'utf8');
}

test('manifest build emits static, dynamic, and catch-all pages with nested layouts and head CSS', async () => {
  const [home, docs, layouts, typescript, reference, routeGraph, staticOutput, notFound] = await Promise.all([
    htmlAt(),
    htmlAt('docs'),
    htmlAt('docs', 'layouts'),
    htmlAt('docs', 'typescript'),
    htmlAt('docs', 'reference'),
    htmlAt('docs', 'reference', 'route-graph'),
    htmlAt('docs', 'reference', 'static-output'),
    fileAt('404.html'),
  ]);

  assert.match(home, /<title>Home · vjsRouter app spike<\/title>/);
  assert.match(docs, /Documentation home/);
  assert.match(docs, /Docs home/);
  assert.match(layouts, /Nested layouts/);
  assert.match(typescript, /TypeScript/);
  assert.match(layouts, /Generated route: \/docs\/layouts\//);
  assert.match(layouts, /Docs home/, 'the nested docs layout wraps generated child routes');
  assert.match(layouts, /data-route-layout="guide"/, 'layout files under a dynamic segment apply to concrete static paths');
  assert.match(reference, /<title>Reference · vjsRouter app spike<\/title>/);
  assert.match(routeGraph, /Generated catch-all route: \/docs\/reference\/route-graph\//);
  assert.match(staticOutput, /Generated catch-all route: \/docs\/reference\/static-output\//);
  assert.match(routeGraph, /Docs home/, 'the captured docs layout is retained for a concrete catch-all path');
  assert.match(notFound, /<title>Page not found · vjsRouter app spike<\/title>/);
  assert.match(notFound, /<h1>This page isn’t here\.<\/h1>/);
  assert.match(notFound, /site-shell/, 'the 404 document uses the root document layout');

  for (const html of [home, docs, layouts, typescript, reference, routeGraph, staticOutput, notFound]) {
    const headEnd = html.indexOf('</head>');
    const bodyStart = html.indexOf('<body>');
    const stylesheet = html.match(/<link rel="stylesheet" href="([^"]+\.css)"\s*\/?\>/);
    assert.ok(stylesheet, 'required styles are linked in initial HTML');
    assert.ok(html.indexOf(stylesheet[0]) < headEnd && headEnd < bodyStart, 'stylesheet link is in the initial head before body content');
    assert.doesNotMatch(html, /<script\b/i, 'the static HTML needs no browser JavaScript for rendering or styling');
  }

  const files = await readdir(path.join(outputDirectory, 'assets'));
  const cssFiles = files.filter((file) => file.endsWith('.css'));
  assert.equal(cssFiles.length, 1, 'the stylesheet is emitted once as a cacheable asset');
  const css = await readFile(path.join(outputDirectory, 'assets', cssFiles[0]), 'utf8');
  assert.match(css, /\.docs-frame/);
  assert.match(css, /@layer/);
});
