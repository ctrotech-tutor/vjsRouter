import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argument = process.argv.find((value) => value.startsWith('--base='));
if (!argument) throw new Error('Pass --base=/ or --base=/vjsRouter');
const baseInput = argument.slice('--base='.length);
const base = baseInput === '/' ? '/' : `/${baseInput.replace(/^\/+|\/+$/g, '')}/`;
const build = spawnSync('npm', ['run', 'build'], {
  cwd: root,
  env: { ...process.env, DOCS_BASE: base },
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (build.status !== 0) process.exit(build.status ?? 1);

const dist = path.join(root, 'dist');
const repositoryRoot = path.dirname(root);
const packageVersion = JSON.parse(fs.readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8')).version;
const homepageHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const gettingStartedHtml = fs.readFileSync(path.join(dist, 'docs', 'getting-started', 'index.html'), 'utf8');
if (!homepageHtml.includes(`vjsrouter ${packageVersion} is on npm.`)) {
  throw new Error(`Built homepage release line does not match package.json version ${packageVersion}.`);
}
if (!gettingStartedHtml.includes(`vjsrouter@${packageVersion}`)) {
  throw new Error(`Built Getting started release claim does not match package.json version ${packageVersion}.`);
}
const routeFiles = [
  'index.html',
  '404.html',
  'docs/index.html',
  'docs/getting-started/index.html',
  'docs/project-model/index.html',
  'docs/layouts-and-html/index.html',
  'docs/design/route-contract/index.html',
  'docs/design/configuration-contract/index.html',
  'docs/design/base-path-contract/index.html',
  'docs/cli-reference/index.html',
  'docs/development-server/index.html',
  'docs/deployment/index.html',
  'docs/browser-runtime/index.html',
  'docs/troubleshooting/index.html',
];
for (const relative of routeFiles) {
  if (!fs.existsSync(path.join(dist, relative))) throw new Error(`Missing built route: ${relative}`);
}
for (const endpoint of ['sitemap.xml', 'robots.txt', 'search-index.json', 'llms.txt']) {
  if (!fs.existsSync(path.join(dist, endpoint))) throw new Error(`Missing generated endpoint: ${endpoint}`);
}
const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
const sitemapPaths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, value]) => new URL(value, 'https://verify.invalid').pathname);
const expectedSitemapPaths = [base, `${base}docs/`, ...routeFiles.slice(3).map((route) => `${base}docs/${route.slice('docs/'.length, -'index.html'.length)}`)];
if (sitemapPaths.length !== expectedSitemapPaths.length || expectedSitemapPaths.some((expected) => !sitemapPaths.includes(expected))) {
  throw new Error(`Sitemap does not contain the expected canonical pages for base ${base}.`);
}
const robots = fs.readFileSync(path.join(dist, 'robots.txt'), 'utf8');
const sitemapOrigin = new URL([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)][0]?.[1] ?? 'https://invalid.example').origin;
if (!robots.includes(`Sitemap: ${sitemapOrigin}${base}sitemap.xml`)) {
  throw new Error(`robots.txt does not point to the canonical sitemap for base ${base}.`);
}
if (!robots.includes(`# AI agent reference: ${sitemapOrigin}${base}llms.txt`)) {
  throw new Error(`robots.txt does not point to the LLM reference for base ${base}.`);
}
const llms = fs.readFileSync(path.join(dist, 'llms.txt'), 'utf8');
if (!llms.startsWith('# vjsRouter\n') || !llms.includes(`(${sitemapOrigin}${base}docs/)`)) {
  throw new Error(`llms.txt is missing its title or base-aware documentation index for base ${base}.`);
}
for (const route of routeFiles.slice(3)) {
  const routePath = `${base}docs/${route.slice('docs/'.length, -'index.html'.length)}`;
  if (!llms.includes(`(${sitemapOrigin}${routePath})`)) throw new Error(`llms.txt is missing the guide link ${routePath}.`);
}
const searchIndex = JSON.parse(fs.readFileSync(path.join(dist, 'search-index.json'), 'utf8'));
if (!Array.isArray(searchIndex) || searchIndex.length !== expectedSitemapPaths.length - 2 || searchIndex.some((item) => !item.href.startsWith(base))) {
  throw new Error(`Search index entries or links are incomplete for base ${base}.`);
}
const htmlFiles = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute);
    else if (entry.name.endsWith('.html')) htmlFiles.push(absolute);
  }
}
walk(dist);
const references = new Set();
const siteOrigin = new URL(process.env.DOCS_SITE ?? 'https://vjsrouter.vercel.app').origin;
const basePrefix = base === '/' ? '' : base.slice(0, -1);
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  const relativeHtml = path.relative(dist, file).split(path.sep).join('/');
  const isDocumentationDetail = relativeHtml.startsWith('docs/') && relativeHtml !== 'docs/index.html';
  const hasSiteHeader = html.includes('<header class="site-header"');
  const hasSiteFooter = html.includes('<footer class="site-footer"');
  if (isDocumentationDetail ? (hasSiteHeader || hasSiteFooter) : (!hasSiteHeader || !hasSiteFooter)) {
    throw new Error(`Unexpected shared site header/footer on ${relativeHtml}; documentation detail pages omit both, while other pages include both.`);
  }
  if (isDocumentationDetail && !html.includes('class="docs-layout"')) {
    throw new Error(`Documentation detail page ${relativeHtml} must use the dedicated documentation layout.`);
  }
  if (relativeHtml === 'docs/development-server/index.html' && (!html.includes('class="toc-rail"') || !html.includes('class="toc-drawer"'))) {
    throw new Error('The development-server guide must include the desktop contents rail and its compact-screen drawer.');
  }
  const headStart = html.indexOf('<head');
  const headEnd = html.indexOf('</head>', headStart);
  const headHtml = headStart === -1 || headEnd === -1 ? '' : html.slice(headStart, headEnd);
  if ((headHtml.split('<title').length - 1) !== 1) {
    throw new Error(`Expected exactly one document <title> in ${path.relative(dist, file)}.`);
  }
  if (relativeHtml === '404.html') {
    if (!html.includes('<meta name="robots" content="noindex, follow"')) {
      throw new Error('The not-found document must not be indexed.');
    }
  } else {
    const routePath = relativeHtml === 'index.html'
      ? '/'
      : `/${relativeHtml.endsWith('/index.html') ? relativeHtml.slice(0, -'index.html'.length) : relativeHtml}`;
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/);
    const expectedCanonical = new URL(`${basePrefix}${routePath}`, siteOrigin).toString();
    if (!canonical || canonical[1] !== expectedCanonical) {
      throw new Error(`Canonical URL for ${relativeHtml} should be ${expectedCanonical}.`);
    }
  }
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const href = match[1].replaceAll('&amp;', '&');
    if (href.startsWith('data:') || href.startsWith('#')) continue;
    let parsed;
    try {
      parsed = new URL(href, 'https://verify.invalid');
    } catch {
      throw new Error(`Invalid link in ${path.relative(dist, file)}: ${href}`);
    }
    if (parsed.origin !== 'https://verify.invalid' || !parsed.pathname.startsWith(base)) continue;
    let relative = parsed.pathname.slice(base.length);
    if (!relative) relative = 'index.html';
    else if (relative.endsWith('/')) relative += 'index.html';
    relative = path.posix.normalize(relative);
    if (relative === '..' || relative.startsWith('../')) throw new Error(`Link escapes the static output under base ${base}: ${href}`);
    references.add(relative);
  }
}
for (const relative of references) {
  if (!fs.existsSync(path.join(dist, ...relative.split('/')))) throw new Error(`Broken internal page or asset under base ${base}: ${relative}`);
}
const cssFiles = [...references].filter((file) => file.endsWith('.css'));
if (cssFiles.length === 0) throw new Error(`No CSS assets referenced under ${base}`);
const cssContent = cssFiles.map((file) => fs.readFileSync(path.join(dist, file), 'utf8')).join('\n');
if (!cssContent.includes('.grid-paper') || !cssContent.includes('.prose')) {
  throw new Error(`Authored styles missing from generated CSS under ${base}`);
}
if (!cssContent.includes('.button-primary') || !cssContent.includes('.skip-link')) {
  throw new Error(`Primary interaction and accessibility styles are missing from generated CSS under ${base}.`);
}
if (!cssContent.includes('overflow-wrap:anywhere')) {
  throw new Error(`Responsive documentation links are missing long-content wrapping styles under ${base}.`);
}
const fontUrls = [...cssContent.matchAll(/url\(["']?([^"')]+\.woff2(?:\?[^"')]+)?)["']?\)/g)].map((match) => match[1]);
if (fontUrls.length === 0) throw new Error(`Expected bundled WOFF2 font assets in generated CSS under ${base}`);
for (const fontUrl of fontUrls) {
  if (!fontUrl.startsWith(base)) throw new Error(`Font URL ${fontUrl} is not prefixed by base ${base}`);
  const relative = fontUrl.slice(base.length).split(/[?#]/, 1)[0];
  if (!fs.existsSync(path.join(dist, relative))) throw new Error(`Broken font asset under base ${base}: ${relative}`);
}
console.log(`Verified ${routeFiles.length - 1} content routes, the 404 page, sitemap and robots, ${references.size} internal links/assets, Tailwind output, and ${fontUrls.length} font URLs for base ${base}`);
