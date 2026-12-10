import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

  assert.match(home, /<title>Home \| vjsRouter<\/title>/);
  assert.match(home, /<meta property="og:title" content="Home \| vjsRouter"\s*\/?\>/);
  assert.match(home, /<link rel="icon" href="\/favicon\.svg" type="image\/svg\+xml"\s*\/?\>/);
  assert.match(docs, /Documentation home/);
  assert.match(docs, /Docs home/);
  assert.match(layouts, /Nested layouts/);
  assert.match(typescript, /TypeScript/);
  assert.match(layouts, /Generated route: \/docs\/(?:<!-- -->)?layouts(?:<!-- -->)?\//);
  assert.match(layouts, /Docs home/, 'the nested docs layout wraps generated child routes');
  assert.match(layouts, /data-route-layout="guide"/, 'layout files under a dynamic segment apply to concrete static paths');
  assert.match(docs, /<title>Documentation \| Docs<\/title>/);
  assert.match(docs, /<meta name="description" content="Start here for layout, route graph, and static output guides\."\s*\/?\>/);
  assert.match(docs, /<link rel="canonical" href="https:\/\/example\.test\/docs\/"\s*\/?\>/);
  assert.match(docs, /<meta property="og:site_name" content="vjsRouter Docs"\s*\/?\>/);
  assert.match(docs, /<meta property="og:url" content="https:\/\/example\.test\/docs\/"\s*\/?\>/);
  assert.equal((docs.match(/<title>/g) ?? []).length, 1, 'overridden titles emit only one title element');
  assert.equal((docs.match(/name="description"/g) ?? []).length, 1, 'overridden descriptions emit only one meta element');
  assert.match(layouts, /<title>Nested layouts \| Guide<\/title>/);
  assert.match(layouts, /<meta property="og:type" content="article"\s*\/?\>/);
  assert.match(layouts, /<link rel="canonical" href="https:\/\/example\.test\/docs\/layouts\/"\s*\/?\>/);
  assert.match(reference, /<title>Reference \| Docs<\/title>/);
  assert.match(routeGraph, /Generated catch-all route: \/docs\/(?:<!-- -->)?reference\/route-graph(?:<!-- -->)?\//);
  assert.match(staticOutput, /Generated catch-all route: \/docs\/(?:<!-- -->)?reference\/static-output(?:<!-- -->)?\//);
  assert.match(routeGraph, /Docs home/, 'the captured docs layout is retained for a concrete catch-all path');
  assert.match(notFound, /<title>Page not found \| vjsRouter<\/title>/);
  assert.match(notFound, /<h1>This page isn’t here\.<\/h1>/);
  assert.match(notFound, /site-shell/, 'the 404 document uses the root document layout');

  for (const [html, expectedStylesheetCount] of [
    [home, 4], [docs, 2], [layouts, 2], [typescript, 2], [reference, 1], [routeGraph, 1], [staticOutput, 1], [notFound, 1],
  ]) {
    const headEnd = html.indexOf('</head>');
    const bodyStart = html.indexOf('<body>');
    const stylesheets = [...html.matchAll(/<link rel="stylesheet" href="([^"]+\.css)"\s*\/?\>/g)];
    assert.equal(stylesheets.length, expectedStylesheetCount, 'only global and route/layout CSS-module bundles are linked in initial HTML');
    assert.ok(stylesheets.every((stylesheet) => html.indexOf(stylesheet[0]) < headEnd && headEnd < bodyStart), 'all required stylesheets are in the initial head before body content');
    if (html === home) {
      assert.match(html, /<script type="module" src="\/assets\/entry-[\w-]+\.js"\s*\/?\>/, 'the route with an island gets a hashed external module entry');
      assert.equal((html.match(/<script type="module"/g) ?? []).length, 1, 'multiple island instances share one external module script');
      assert.match(html, /data-vjs-island="counter" data-vjs-props="\{&quot;initialCount&quot;:0,&quot;label&quot;:&quot;Demo count&quot;\}"/, 'the island props are JSON-serialized into escaped data attributes');
      assert.match(html, /data-vjs-island="counter" data-vjs-props="\{&quot;initialCount&quot;:4,&quot;label&quot;:&quot;Second count&quot;\}"/, 'each island gets its own escaped JSON props');
      assert.equal((html.match(/data-vjs-island="counter"/g) ?? []).length, 2, 'multiple instances share a single route entry');
      assert.match(html, /data-vjs-island="status" data-vjs-props="\{&quot;label&quot;:&quot;Build&quot;,&quot;initialOnline&quot;:true\}"/, 'a second island type is serialized independently');
      assert.match(html, /Demo count(?:<!-- -->)?:/, 'the island is server-rendered into the initial document');
      assert.match(html, /Build(?:<!-- -->)?:\s*(?:<!-- -->)?online/, 'the second island type is server-rendered too');
    } else {
      assert.doesNotMatch(html, /<script\b/i, 'routes without islands do not load the browser bundle');
    }
  }

  assert.match(home, /href="\/assets\/home-[\w-]+\.css"/);
  assert.match(home, /href="\/assets\/counter-[\w-]+\.css"/, 'island component styles are included in initial HTML even before hydration');
  assert.doesNotMatch(home, /href="\/assets\/(?:docs|guide)-/);
  assert.match(docs, /href="\/assets\/docs-[\w-]+\.css"/);
  assert.doesNotMatch(docs, /href="\/assets\/(?:home|guide)-/);
  assert.match(layouts, /href="\/assets\/guide-[\w-]+\.css"/);
  assert.doesNotMatch(layouts, /href="\/assets\/(?:home|docs)-/);
  for (const html of [reference, routeGraph, staticOutput, notFound]) {
    assert.doesNotMatch(html, /href="\/assets\/(?:home|docs|guide)-/);
  }

  const files = await readdir(path.join(outputDirectory, 'assets'));
  assert.ok(!files.some((file) => file.endsWith('.map')), 'Vite does not emit source maps in this static output slice');
  const cssFiles = files.filter((file) => file.endsWith('.css'));
  assert.equal(cssFiles.length, 6, 'Vite emits one global stylesheet and one scoped bundle per module');
  assert.ok(files.some((file) => /^entry-[\w-]+\.js$/.test(file)), 'the explicit island entry is bundled as a hashed browser asset');
  assert.ok(files.some((file) => /^counter-[\w-]+\.js$/.test(file)), 'the counter component is a lazy browser chunk');
  assert.ok(files.some((file) => /^status-[\w-]+\.js$/.test(file)), 'the second island type is a separate lazy browser chunk');
  assert.ok(!files.some((file) => /\.module\.css\.js$/.test(file)), 'CSS-only module shims are removed from the browser output');
  assert.ok(cssFiles.every((file) => /^(site|home|docs|guide|counter|status)-[\w-]+\.css$/.test(file)), 'each stylesheet has a content-hashed output name');
  const css = (await Promise.all(cssFiles.map((file) => readFile(path.join(outputDirectory, 'assets', file), 'utf8')))).join('\n');
  assert.match(css, /\.docs-frame/);
  assert.match(css, /@layer/);
  assert.match(css, /--page-background/, 'the imported token stylesheet is included in the CSS graph');
  const localClasses = [...new Set([home, docs].flatMap((html) =>
    [...html.matchAll(/class="([^"]+)"/g)].flatMap((match) => match[1].split(/\s+/)),
  ))].filter((className) => className.startsWith('_'));
  assert.ok(localClasses.length >= 6, 'server-rendered HTML uses generated local classes from both CSS modules');
  for (const className of localClasses) assert.ok(css.includes(`.${className}`), `${className} is present in emitted CSS`);
  const homeTitleClass = [...home.matchAll(/class="([^"]+)"/g)].map((match) => match[1]).find((value) => value.startsWith('_title_'));
  const docsTitleClass = [...docs.matchAll(/class="([^"]+)"/g)].map((match) => match[1]).find((value) => value.startsWith('_title_'));
  assert.ok(homeTitleClass && docsTitleClass);
  assert.notEqual(homeTitleClass, docsTitleClass, 'identical local names in separate files are isolated');
  const guideClass = layouts.match(/<article[^>]*class="([^"]+)"/)?.[1];
  assert.ok(guideClass?.startsWith('_guideFrame_'), 'dynamic-segment layouts also receive their local stylesheet mapping');
  assert.ok(css.includes(`.${guideClass}`), 'the nested layout class maps to emitted CSS');
  assert.doesNotMatch(css, /\.(?:home|title|description|summary|guideFrame)\b/, 'module-local names are not emitted as global selectors');
  assert.match(css, /route-mark-[\w-]+\.svg/, 'CSS image URLs are rewritten to a hashed emitted asset');
  const routeMark = files.find((file) => /^route-mark-[\w-]+\.svg$/.test(file));
  assert.ok(routeMark, 'Vite emits the referenced SVG next to the compiled stylesheet');
  assert.match(css, /@font-face[^}]*font-family:IBM Plex Sans Variable[^}]*font-display:swap/s, 'font-face uses a non-blocking swap policy');
  assert.match(css, /font-weight:100 700/, 'the variable font weight range is preserved');
  assert.match(css, /font-stretch:75% 100%/, 'the variable font width range is preserved');
  const variableFont = files.find((file) => /^ibm-plex-sans-latin-wght-normal-[\w-]+\.woff2$/.test(file));
  assert.ok(variableFont, 'Vite emits the referenced WOFF2 font with a content hash');
  assert.ok(css.includes(variableFont), 'the font-face points at its emitted WOFF2 asset');
  const fontSource = await readFile(path.join(projectRoot, 'src', 'assets', 'fonts', 'ibm-plex-sans-latin-wght-normal.woff2'));
  const fontOutput = await readFile(path.join(outputDirectory, 'assets', variableFont));
  assert.deepEqual(fontOutput, fontSource, 'Vite preserves the vendored font bytes');
  const fontHash = createHash('sha256').update(fontSource).digest('hex');
  const fontProvenance = await readFile(path.join(projectRoot, 'src', 'assets', 'fonts', 'README.md'), 'utf8');
  assert.ok(fontProvenance.includes(`SHA-256: \`${fontHash}\``), 'the provenance note records the source font digest');
  const fontLicense = await fileAt('licenses', 'OFL-1.1-IBM-Plex-Sans.txt');
  assert.match(fontLicense, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.equal(fontLicense, await readFile(path.join(projectRoot, 'public', 'licenses', 'OFL-1.1-IBM-Plex-Sans.txt'), 'utf8'), 'font license is copied into static output');
  const publicIcon = await fileAt('favicon.svg');
  assert.match(publicIcon, /<svg\b/, 'public assets are copied without joining the authored CSS bundle');
  assert.equal(publicIcon, await readFile(path.join(projectRoot, 'public', 'favicon.svg'), 'utf8'), 'public assets are copied byte-for-byte');
});
