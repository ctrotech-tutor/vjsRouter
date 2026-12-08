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
const routeFiles = [
  'index.html',
  'docs/index.html',
  'docs/getting-started/index.html',
  'docs/design/route-contract/index.html',
  'docs/design/configuration-contract/index.html',
  'docs/design/base-path-contract/index.html',
];
for (const relative of routeFiles) {
  if (!fs.existsSync(path.join(dist, relative))) throw new Error(`Missing built route: ${relative}`);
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
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const href = match[1].replaceAll('&amp;', '&');
    if (!href.startsWith(base) || href.startsWith('http') || href.startsWith('data:') || href.startsWith('#')) continue;
    const pathname = href.slice(base.length).split(/[?#]/, 1)[0];
    if (!pathname || pathname.endsWith('/')) continue;
    references.add(pathname);
  }
}
for (const relative of references) {
  if (!fs.existsSync(path.join(dist, relative))) throw new Error(`Broken static asset under base ${base}: ${relative}`);
}
const cssFiles = [...references].filter((file) => file.endsWith('.css'));
if (cssFiles.length === 0) throw new Error(`No CSS assets referenced under ${base}`);
const cssContent = cssFiles.map((file) => fs.readFileSync(path.join(dist, file), 'utf8')).join('\n');
if (!cssContent.includes('.grid-paper') || !cssContent.includes('.prose')) {
  throw new Error(`Authored styles missing from generated CSS under ${base}`);
}
if (!cssContent.includes('.bg-moss') || !cssContent.includes('focus\\:not-sr-only')) {
  throw new Error(`Tailwind utility output missing from generated CSS under ${base}`);
}
const fontUrls = [...cssContent.matchAll(/url\(["']?([^"')]+\.woff2(?:\?[^"')]+)?)["']?\)/g)].map((match) => match[1]);
if (fontUrls.length === 0) throw new Error(`Expected bundled WOFF2 font assets in generated CSS under ${base}`);
for (const fontUrl of fontUrls) {
  if (!fontUrl.startsWith(base)) throw new Error(`Font URL ${fontUrl} is not prefixed by base ${base}`);
  const relative = fontUrl.slice(base.length).split(/[?#]/, 1)[0];
  if (!fs.existsSync(path.join(dist, relative))) throw new Error(`Broken font asset under base ${base}: ${relative}`);
}
console.log(`Verified ${routeFiles.length} static routes, ${references.size} linked assets, Tailwind output, and ${fontUrls.length} font URLs for base ${base}`);
