import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {
  createRouteManifest,
  normalizeRequestPath,
  outputFor,
  parseRouteSegments,
  resolveRoute,
  routePattern,
  serializeRouteManifest,
} from '../scripts/framework/route-graph.mjs';

function route(rawSegments, source, staticParams = [{}]) {
  return { rawSegments, source, staticParams };
}

test('parses static, single-parameter, and terminal catch-all segments into explicit route patterns', () => {
  const params = parseRouteSegments(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx');
  const catchAll = parseRouteSegments(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx');
  assert.deepEqual(params, [
    { kind: 'static', value: 'docs' },
    { kind: 'parameter', name: 'slug' },
  ]);
  assert.deepEqual(catchAll, [
    { kind: 'static', value: 'docs' },
    { kind: 'catchAll', name: 'parts' },
  ]);
  assert.equal(routePattern([]), '/');
  assert.equal(routePattern(params), '/docs/[slug]/');
  assert.equal(routePattern(catchAll), '/docs/[...parts]/');
});

test('rejects invalid static segments, parameter names, repeated names, and non-terminal catch-alls', () => {
  const invalid = [
    [['Upper'], /invalid static route segment/],
    [['two words'], /invalid static route segment/],
    [['con'], /invalid static route segment/],
    [['[Slug]'], /invalid static route segment/],
    [['[1slug]'], /invalid static route segment/],
    [['[slug]', '[slug]'], /parameter "slug" is repeated/],
    [['[...parts]', 'tail'], /catch-all route segment must be last/],
    [['[...parts]', '[...other]'], /catch-all route segment must be last/],
  ];
  for (const [segments, expected] of invalid) {
    assert.throws(() => parseRouteSegments(segments, 'fixture'), expected, segments.join('/'));
  }
});

test('sorts routes by trie-style specificity independently of definition order', () => {
  const manifest = createRouteManifest([
    route(['[...all]'], 'src/app/[...all]/page.tsx', [{ all: ['anything'] }]),
    route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx', [{ parts: ['other'] }]),
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'named' }]),
    route(['[id]'], 'src/app/[id]/page.tsx', [{ id: 'root' }]),
    route(['docs', 'guide'], 'src/app/docs/guide/page.tsx'),
  ]);
  assert.deepEqual(manifest.routes.map(({ pattern }) => pattern), [
    '/docs/guide/',
    '/docs/[slug]/',
    '/docs/[...parts]/',
    '/[id]/',
    '/[...all]/',
  ]);
});

test('rejects absolute, traversal, backslash, and malformed manifest source paths', () => {
  for (const source of ['/src/app/page.tsx', '../outside/page.tsx', 'src\\app\\page.tsx', 'C:/project/page.tsx']) {
    assert.throws(() => createRouteManifest([route([], source)]), /normalized project-relative source path/);
  }
  assert.throws(() => createRouteManifest([
    { ...route([], 'src/app/page.tsx'), layouts: ['src/app/../layout.tsx'] },
  ]), /normalized project-relative source path/);
});

test('rejects same-shape parameter and catch-all patterns as ambiguous', () => {
  assert.throws(() => createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'one' }]),
    route(['docs', '[name]'], 'src/app/docs/[name]/page.tsx', [{ name: 'two' }]),
  ]), /Ambiguous route patterns ".*\[slug\].*\[name\]/);

  assert.throws(() => createRouteManifest([
    route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx', [{ parts: ['one'] }]),
    route(['docs', '[...items]'], 'src/app/docs/[...items]/page.tsx', [{ items: ['two'] }]),
  ]), /Ambiguous route patterns/);
});

test('expands finite dynamic and non-empty catch-all params into canonical output paths', () => {
  const manifest = createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'guide' }]),
    route(['reference', '[...parts]'], 'src/app/reference/[...parts]/page.tsx', [
      { parts: ['routing', 'safety'] },
      { parts: ['assets'] },
    ]),
  ]);
  assert.deepEqual(manifest.staticRoutes.map(({ pathname, output, params }) => ({ pathname, output, params })), [
    { pathname: '/docs/guide/', output: 'docs/guide/index.html', params: { slug: 'guide' } },
    { pathname: '/reference/assets/', output: 'reference/assets/index.html', params: { parts: ['assets'] } },
    { pathname: '/reference/routing/safety/', output: 'reference/routing/safety/index.html', params: { parts: ['routing', 'safety'] } },
  ]);
});

test('requires exact plain-object parameter sets and portable generated path values', () => {
  const circular = {};
  circular.self = circular;
  const symbolParams = { slug: 'valid' };
  symbolParams[Symbol('extra')] = 'invalid';
  const hiddenParams = { slug: 'valid' };
  Object.defineProperty(hiddenParams, 'extra', { value: 'invalid' });
  const cases = [
    { params: [], message: /plain objects/ },
    { params: { slug: 'valid', extra: 'unexpected' }, message: /keys must be exactly: slug/ },
    { params: symbolParams, message: /keys must be exactly: slug/ },
    { params: hiddenParams, message: /keys must be exactly: slug/ },
    { params: {}, message: /keys must be exactly: slug/ },
    { params: { slug: 'Upper' }, message: /portable lower-case URL segment/ },
    { params: { slug: '../escape' }, message: /portable lower-case URL segment/ },
    { params: { slug: 'two words' }, message: /portable lower-case URL segment/ },
    { params: { slug: 'con' }, message: /portable lower-case URL segment/ },
    { params: { slug: ['not', 'scalar'] }, message: /portable lower-case URL segment/ },
    { params: { slug: 1n }, message: /received bigint/ },
    { params: { slug: Symbol('invalid') }, message: /received symbol/ },
    { params: { slug: circular }, message: /received object/ },
  ];
  for (const { params, message } of cases) {
    assert.throws(() => createRouteManifest([
      route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [params]),
    ]), message);
  }

  for (const parts of [[], '../secret', ['valid', 'Upper'], ['a/b'], [1n], [Symbol('invalid')]]) {
    assert.throws(() => createRouteManifest([
      route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx', [{ parts }]),
    ]), /catch-all parameter "parts"/);
  }
  assert.throws(() => createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', []),
  ]), /generateStaticParams\(\) must return a non-empty array/);
});

test('rejects duplicate generated URLs before any renderer writes output', () => {
  assert.throws(() => createRouteManifest([
    route(['docs', 'guide'], 'src/app/docs/guide/page.tsx'),
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'guide' }]),
  ]), /Static output collision at "\/docs\/guide\/"/);

  assert.throws(() => createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'same' }, { slug: 'same' }]),
  ]), /Static output collision/);
});

test('resolves static before parameter and catch-all routes and keeps catch-all params as segments', () => {
  const manifest = createRouteManifest([
    route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx', [{ parts: ['placeholder'] }]),
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'sample' }]),
    route(['docs', 'guide'], 'src/app/docs/guide/page.tsx'),
  ]);
  const fixed = resolveRoute(manifest, '/docs/guide/');
  assert.equal(fixed.kind, 'page');
  assert.equal(fixed.route.source, 'src/app/docs/guide/page.tsx');
  assert.deepEqual(fixed.params, {});

  const parameter = resolveRoute(manifest, '/docs/another/');
  assert.equal(parameter.route.source, 'src/app/docs/[slug]/page.tsx');
  assert.deepEqual(parameter.params, { slug: 'another' });

  const catchAll = resolveRoute(manifest, '/docs/more/than/one/');
  assert.equal(catchAll.route.source, 'src/app/docs/[...parts]/page.tsx');
  assert.deepEqual(catchAll.params, { parts: ['more', 'than', 'one'] });
  assert.equal(resolveRoute(manifest, '/unknown/').kind, 'not-found');
});

test('decodes request params exactly once and returns canonical path, query, and redirect status', () => {
  const manifest = createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'placeholder' }]),
  ]);
  const alias = resolveRoute(manifest, '/docs/a%20b?mode=read');
  assert.deepEqual(alias.params, { slug: 'a b' });
  assert.equal(alias.pathname, '/docs/a%20b/');
  assert.equal(alias.search, '?mode=read');
  assert.equal(alias.needsRedirect, true);

  const canonical = resolveRoute(manifest, '/docs/a%20b/?mode=read');
  assert.equal(canonical.needsRedirect, false);
  assert.equal(resolveRoute(manifest, '/docs/%252e%252e/').params.slug, '%2e%2e');
});

test('rejects malformed, traversal, encoded-separator, control-character, and authority-like request paths', () => {
  const invalid = [
    '//example.test/path',
    'https://example.test/path',
    '/docs/%',
    '/docs/%2e%2e/',
    '/docs/%2fsecret/',
    '/docs/%5csecret/',
    '/docs/%00/',
    '/docs/%C2%85/',
    '/../secret/',
    '/docs/../secret/',
  ];
  for (const requestTarget of invalid) {
    assert.throws(() => normalizeRequestPath(requestTarget), undefined, requestTarget);
  }
});

test('contains generated output paths under an absolute output root', () => {
  const root = path.resolve('/tmp/vjsrouter-output');
  assert.equal(outputFor(root, []), path.join(root, 'index.html'));
  assert.equal(outputFor(root, ['docs', 'guide']), path.join(root, 'docs', 'guide', 'index.html'));
  for (const segments of [['..'], ['docs', '../outside'], ['docs\\outside'], ['CON']]) {
    assert.throws(() => outputFor(root, segments), /safe portable URL segments/);
  }
  assert.throws(() => outputFor('relative-output', ['docs']), /absolute path/);
});

test('serializes a route manifest deterministically across route, static-param, and parameter-key order', () => {
  const docs = route(['docs', '[category]', '[slug]'], 'src/app/docs/[category]/[slug]/page.tsx', [
    { slug: 'two', category: 'guides' },
    { slug: 'one', category: 'guides' },
  ]);
  const blog = route(['blog', '[...parts]'], 'src/app/blog/[...parts]/page.tsx', [
    { parts: ['zebra'] },
    { parts: ['alpha', 'deep'] },
  ]);
  const first = createRouteManifest([docs, blog]);
  const reordered = createRouteManifest([
    route(['blog', '[...parts]'], blog.source, [...blog.staticParams].reverse()),
    route(['docs', '[category]', '[slug]'], docs.source, docs.staticParams.map(({ category, slug }) => ({ category, slug })).reverse()),
  ]);
  assert.equal(serializeRouteManifest(first), serializeRouteManifest(reordered));
});
