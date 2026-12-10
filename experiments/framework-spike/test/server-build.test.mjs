import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { manifest, renderRoute, startNodeServer } from '../dist-ssr/server/entry.mjs';
import { startNodeRuntime } from '../scripts/framework/server-runtime.mjs';
import { fileURLToPath } from 'node:url';

const builtOutput = fileURLToPath(new URL('../dist-ssr/', import.meta.url));

function request(address, pathname, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: address.address, port: address.port, path: pathname, method }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('built production server serves generated HTML, static assets, and real SSR modules', async () => {
  const root = manifest.routes.find((route) => route.pattern === '/');
  const dynamic = manifest.routes.find((route) => route.pattern === '/docs/[slug]/');
  assert.equal(root.renderMode, 'static');
  assert.equal(dynamic.renderMode, 'hybrid');
  assert.deepEqual(manifest.staticRoutes.map(({ pathname }) => pathname), ['/', '/docs/popular/']);

  const runtime = await startNodeServer({ port: 0, logger: { error() {} } });
  try {
    const home = await request(runtime.address, '/');
    assert.equal(home.status, 200);
    assert.match(home.body, /Static home from built output/);

    const prerendered = await request(runtime.address, '/docs/popular/');
    assert.equal(prerendered.status, 200);
    assert.match(prerendered.body, /<title>Guide popular \| SSR fixture<\/title>/);
    assert.match(prerendered.body, /Built SSR guide: (?:<!-- -->)?popular/);

    const ssr = await request(runtime.address, '/docs/a%20b/');
    assert.equal(ssr.status, 200);
    assert.match(ssr.headers['content-type'], /^text\/html/);
    assert.match(ssr.body, /<title>Guide a b \| SSR fixture<\/title>/);
    assert.match(ssr.body, /Built SSR guide: (?:<!-- -->)?a b/);
    const prebuiltStylesheet = prerendered.body.match(/<link rel="stylesheet" href="([^"]+\.css)"/);
    const fallbackStylesheet = ssr.body.match(/<link rel="stylesheet" href="([^"]+\.css)"/);
    assert.equal(fallbackStylesheet?.[1], prebuiltStylesheet?.[1], 'static and SSR paths link the same global stylesheet graph');

    const escaped = await request(runtime.address, '/docs/%3Cscript%3E/');
    assert.equal(escaped.status, 200);
    assert.match(escaped.body, /Built SSR guide: (?:<!-- -->)?&lt;script&gt;/);
    assert.doesNotMatch(escaped.body, /<script>/);

    const redirect = await request(runtime.address, '/docs/a%20b?tab=one');
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.location, '/docs/a%20b/?tab=one');
    assert.equal((await request(runtime.address, '/docs/%2e%2e/')).status, 400);

    const unknownCanonical = await request(runtime.address, '/missing?from=test');
    assert.equal(unknownCanonical.status, 308);
    assert.equal(unknownCanonical.headers.location, '/missing/?from=test');
    const notFound = await request(runtime.address, '/missing/');
    assert.equal(notFound.status, 404);
    assert.match(notFound.body, /SSR fixture not found/);

    const css = manifest.staticAssets.find((asset) => asset.pathname.endsWith('.css'));
    assert.ok(css, 'the server manifest records emitted CSS artifacts');
    const asset = await request(runtime.address, css.pathname);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers['content-type'], 'text/css; charset=utf-8');
    assert.match(asset.body, /body/);
  } finally {
    await runtime.close();
  }
});

test('a missing built static artifact fails closed with a generic server error', async () => {
  const missingManifest = {
    ...manifest,
    staticRoutes: manifest.staticRoutes.map((route) => ({ ...route, output: 'missing/index.html' })),
  };
  const errors = [];
  const runtime = await startNodeRuntime({
    manifest: missingManifest,
    staticDirectory: builtOutput,
    renderRoute,
    port: 0,
    logger: { error(message) { errors.push(message); } },
  });
  try {
    const response = await request(runtime.address, '/');
    assert.equal(response.status, 500);
    assert.equal(response.body, 'Internal server error.\n');
    assert.ok(errors.some((message) => message.includes('Built route')));
  } finally {
    await runtime.close();
  }
});
