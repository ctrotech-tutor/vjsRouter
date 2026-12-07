import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSite } from '../lib/build/build.js';

const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function startMountedStaticHost(outputDirectory, basePath) {
  const root = path.resolve(outputDirectory);
  const mountPrefix = basePath === '/' ? '/' : basePath.slice(0, -1);
  const server = http.createServer(async (request, response) => {
    const requestTarget = request.url ?? '/';
    let url;
    try {
      url = new URL(requestTarget, 'http://static-host.invalid');
    } catch {
      response.writeHead(400).end();
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }

    if (basePath !== '/' && url.pathname === mountPrefix) {
      response.writeHead(308, { location: `${basePath}${url.search}` }).end();
      return;
    }
    if (basePath !== '/' && !url.pathname.startsWith(basePath)) {
      response.writeHead(404).end();
      return;
    }

    let relativePath;
    try {
      relativePath = decodeURIComponent(basePath === '/' ? url.pathname.slice(1) : url.pathname.slice(basePath.length));
    } catch {
      response.writeHead(400).end();
      return;
    }

    const candidate = path.resolve(root, relativePath);
    if (!isWithin(root, candidate)) {
      response.writeHead(404).end();
      return;
    }

    try {
      let target = candidate;
      const info = await stat(target);
      if (info.isDirectory()) {
        if (!url.pathname.endsWith('/')) {
          response.writeHead(308, { location: `${url.pathname}/${url.search}` }).end();
          return;
        }
        target = path.join(target, 'index.html');
      }
      const contents = await readFile(target);
      response.writeHead(200, { 'content-length': contents.byteLength });
      response.end(request.method === 'HEAD' ? undefined : contents);
    } catch {
      response.writeHead(404).end();
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Static test host did not bind to a TCP port.'));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((closeResolve, closeReject) => {
          server.close((error) => error ? closeReject(error) : closeResolve());
        }),
      });
    });
  });
}

test('built files work when a static host mounts the output tree at basePath', async (t) => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-static-mount-'));
  t.after(() => rm(projectRoot, { recursive: true, force: true }));

  const pages = path.join(projectRoot, 'src', 'pages');
  const publicDirectory = path.join(projectRoot, 'public');
  await mkdir(path.join(pages, 'about'), { recursive: true });
  await mkdir(path.join(publicDirectory, 'assets'), { recursive: true });
  await mkdir(path.join(publicDirectory, 'images'), { recursive: true });
  await writeFile(
    path.join(pages, 'index.html'),
    html('Home', '<link rel="stylesheet" href="/assets/site.css"><a href="/about/">About</a>'),
  );
  await writeFile(path.join(pages, 'about', 'index.html'), html('About', '<h1>About page</h1>'));
  await writeFile(path.join(publicDirectory, 'assets', 'site.css'), 'body { background: url("/images/pattern.svg"); }');
  await writeFile(path.join(publicDirectory, 'images', 'pattern.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await writeFile(path.join(projectRoot, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/docs/' }));

  const { outputDirectory } = await buildSite(projectRoot);
  const rootEntries = await readdir(outputDirectory);
  assert.ok(rootEntries.includes('about'));
  assert.ok(rootEntries.includes('assets'));
  assert.ok(rootEntries.includes('images'));
  assert.ok(!rootEntries.includes('docs'), 'basePath must not add a duplicate directory to the output tree');

  const host = await startMountedStaticHost(outputDirectory, '/docs/');
  t.after(host.close);

  const rootPage = await fetch(`${host.baseUrl}/docs/`);
  assert.equal(rootPage.status, 200);
  const rootHtml = await rootPage.text();
  assert.match(rootHtml, /href="\/docs\/assets\/site\.css"/);
  assert.match(rootHtml, /href="\/docs\/about\/"/);

  const nestedPage = await fetch(`${host.baseUrl}/docs/about/`);
  assert.equal(nestedPage.status, 200);
  assert.match(await nestedPage.text(), /<h1>About page<\/h1>/);

  const stylesheet = await fetch(`${host.baseUrl}/docs/assets/site.css`);
  assert.equal(stylesheet.status, 200);
  assert.match(await stylesheet.text(), /url\("\/docs\/images\/pattern\.svg"\)/);

  const image = await fetch(`${host.baseUrl}/docs/images/pattern.svg`);
  assert.equal(image.status, 200);
  assert.match(await image.text(), /<svg/);

  const canonical = await fetch(`${host.baseUrl}/docs?from=nav`, { redirect: 'manual' });
  assert.equal(canonical.status, 308);
  assert.equal(canonical.headers.get('location'), '/docs/?from=nav');
  assert.equal((await fetch(`${host.baseUrl}/about/`)).status, 404);
  assert.equal((await fetch(`${host.baseUrl}/docs/missing/`)).status, 404);

  const head = await fetch(`${host.baseUrl}/docs/about/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(await readFile(path.join(outputDirectory, 'about', 'index.html')))));
  assert.equal(await head.text(), '');
});
