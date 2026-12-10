import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { createRouteManifest, parseRouteSegments, routePattern } from '../scripts/framework/route-graph.mjs';
import { startNodeRuntime } from '../scripts/framework/server-runtime.mjs';

const output = fileURLToPath(new URL('../dist/', import.meta.url));
let runtime;
let address;
let renderCalls;

function request(pathname, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: address.address, port: address.port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  await access(path.join(output, 'index.html'));
  const definitions = [
    {
      pattern: '/',
      source: 'src/app/page.tsx',
      segments: [],
      layouts: [],
      staticParams: [{}],
    },
    {
      pattern: '/docs/[slug]/',
      source: 'src/app/docs/[slug]/page.tsx',
      segments: parseRouteSegments(['docs', '[slug]']),
      layouts: [],
      staticParams: [],
      renderMode: 'ssr',
    },
  ];
  definitions[0].pattern = routePattern(definitions[0].segments);
  const manifest = createRouteManifest(definitions);
  renderCalls = [];
  runtime = await startNodeRuntime({
    manifest,
    staticDirectory: output,
    port: 0,
    renderRoute: async ({ route, params, pathname }) => {
      renderCalls.push({ route: route.source, params, pathname });
      return `<!doctype html>${renderToString(React.createElement('h1', null, params.slug))}`;
    },
    logger: { error() {} },
  });
  address = runtime.address;
});

after(async () => {
  await runtime?.close();
});

test('serves generated HTML directly and does not invoke SSR for static routes', async () => {
  await assert.rejects(access(path.join(output, 'server')));
  const response = await request('/');
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /^text\/html; charset=utf-8$/);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.match(response.body, /One route graph, complete HTML\./);
  assert.deepEqual(renderCalls, []);
});

test('SSR renders a request-time dynamic route with decoded validated params', async () => {
  const response = await request('/docs/hello-world/');
  assert.equal(response.status, 200);
  assert.match(response.body, /<h1>hello-world<\/h1>/);
  assert.deepEqual(renderCalls, [{
    route: 'src/app/docs/[slug]/page.tsx',
    params: { slug: 'hello-world' },
    pathname: '/docs/hello-world/',
  }]);
});

test('uses React SSR escaping for request-controlled route params', async () => {
  const response = await request('/docs/%3Cscript%3E/');
  assert.equal(response.status, 200);
  assert.ok(response.body.includes('<h1>&lt;script&gt;</h1>'));
  assert.doesNotMatch(response.body, /<script>/);
});

test('canonicalizes safe paths before lookup while preserving query strings', async () => {
  renderCalls.length = 0;
  const redirect = await request('/docs/hello-world?tab=one');
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.location, '/docs/hello-world/?tab=one');
  assert.equal(renderCalls.length, 0);
  assert.equal((await request('/docs/%68ello-world/')).status, 308);
  assert.equal((await request('/docs/hello-world/')).status, 200);
});

test('rejects traversal, encoded separators and malformed escapes without reaching SSR', async () => {
  renderCalls.length = 0;
  for (const target of ['/docs/%2e%2e/', '/docs/a%2fb/', '/docs/%5cadmin/', '/docs/%ZZ/']) {
    assert.equal((await request(target)).status, 400, target);
  }
  assert.equal(renderCalls.length, 0);
});

test('serves the built app-level 404 when an SSR renderer returns null, and a plain 404 without one', async () => {
  const fallbackRuntime = await startNodeRuntime({
    manifest: runtimeManifestWithDynamicRoute(),
    staticDirectory: output,
    renderRoute: async () => null,
    port: 0,
    logger: { error() {} },
  });
  try {
    const response = await fetch(`http://127.0.0.1:${fallbackRuntime.address.port}/docs/missing/`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /^text\/plain/);
    assert.equal(await response.text(), 'Not found.\n');
  } finally {
    await fallbackRuntime.close();
  }
});

test('returns 404 for unknown paths and for non-generated static dynamic routes', async () => {
  assert.equal((await request('/missing/')).status, 404);
  assert.equal((await request('/docs/')).status, 404);
});

test('limits methods, request bodies, target length, and HEAD response bodies', async () => {
  const post = await request('/docs/hello-world/', 'POST');
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET, HEAD');
  assert.equal((await request('/docs/hello-world/', 'GET', { 'content-length': '4' })).status, 413);
  assert.equal((await request(`/${'a'.repeat(9 * 1024)}`)).status, 414);
  const head = await request('/docs/hello-world/', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  const missingHead = await request('/missing/', 'HEAD');
  assert.equal(missingHead.status, 404);
  assert.equal(missingHead.body, '');
});

test('maps renderer failures to a generic 500 and logs details server-side', async () => {
  const broken = await startNodeRuntime({
    manifest: runtimeManifestWithDynamicRoute(),
    staticDirectory: output,
    port: 0,
    renderRoute: async () => { throw new Error('sensitive implementation detail'); },
    logger: { error(message) { assert.match(message, /SSR render failed/); } },
  });
  try {
    const result = await new Promise((resolve, reject) => {
      http.get({ host: broken.address.address, port: broken.address.port, path: '/docs/secret/' }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }));
      }).on('error', reject);
    });
    assert.equal(result.status, 500);
    assert.doesNotMatch(result.body, /sensitive implementation detail/);
  } finally {
    await broken.close();
  }
});

test('caps concurrent SSR requests and admits queued retries once capacity is released', async () => {
  const total = 32;
  let started = 0;
  let markFull;
  let release;
  const allStarted = new Promise((resolve) => { markFull = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const bounded = await startNodeRuntime({
    manifest: runtimeManifestWithDynamicRoute(),
    staticDirectory: output,
    port: 0,
    renderRoute: () => {
      started += 1;
      if (started === total) markFull();
      return gate.then(() => '<h1>released</h1>');
    },
    logger: { error() {} },
  });
  const base = `http://${bounded.address.address}:${bounded.address.port}`;
  let pending;
  try {
    pending = Array.from({ length: total }, (_, index) => fetch(`${base}/docs/item-${index}/`));
    await allStarted;
    const overloaded = await fetch(`${base}/docs/extra/`);
    assert.equal(overloaded.status, 503);
    assert.equal(overloaded.headers.get('retry-after'), '1');
    release();
    const responses = await Promise.all(pending);
    assert.ok(responses.every((response) => response.status === 200));
  } finally {
    release();
    await Promise.allSettled(pending ?? []);
    await bounded.close();
  }
});

test('rejects unsafe manifest output paths before opening a listener', async () => {
  const manifest = createRouteManifest([{
    pattern: '/',
    source: 'src/app/page.tsx',
    segments: [],
    layouts: [],
    staticParams: [{}],
  }]);
  manifest.staticRoutes[0].output = '../outside.html';
  assert.throws(() => startNodeRuntime({ manifest, staticDirectory: output, port: 0 }), /output path outside the static directory/);

  const badAssetManifest = createRouteManifest([{
    pattern: '/',
    source: 'src/app/page.tsx',
    segments: [],
    layouts: [],
    staticParams: [{}],
  }]);
  badAssetManifest.staticAssets = [{ pathname: '/x.css', output: 'x.css', contentType: 'text/css\r\nX-Injected: yes' }];
  assert.throws(() => startNodeRuntime({ manifest: badAssetManifest, staticDirectory: output, port: 0 }), /unsafe asset content type/);
});

function runtimeManifestWithDynamicRoute() {
  return createRouteManifest([{
    pattern: '/docs/[slug]/',
    source: 'src/app/docs/[slug]/page.tsx',
    segments: parseRouteSegments(['docs', '[slug]']),
    layouts: [],
    staticParams: [],
    renderMode: 'ssr',
  }]);
}
