import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRouteManifest,
  parseRouteSegments,
  resolveRoute,
  routePattern,
  serializeRouteManifest,
} from '../scripts/framework/route-graph.mjs';

function route(rawSegments, source, staticParams = [{}]) {
  const segments = parseRouteSegments(rawSegments, source);
  return {
    pattern: routePattern(segments),
    source,
    segments,
    layouts: ['src/app/layout.tsx'],
    staticParams,
  };
}

function precedenceFixture() {
  return createRouteManifest([
    route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx', [{ parts: ['guide', 'deep'] }]),
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'other' }]),
    route(['docs', 'guide'], 'src/app/docs/guide/page.tsx'),
  ]);
}

test('route parser accepts static, dynamic, and terminal non-empty catch-all segments', () => {
  assert.deepEqual(parseRouteSegments([]), []);
  assert.equal(routePattern(parseRouteSegments(['docs', 'guide'])), '/docs/guide/');
  assert.equal(routePattern(parseRouteSegments(['docs', '[slug]'])), '/docs/[slug]/');
  assert.equal(routePattern(parseRouteSegments(['docs', '[...parts]'])), '/docs/[...parts]/');
  assert.throws(() => parseRouteSegments(['docs', '[...parts]', 'more']), /catch-all route segment must be last/);
  assert.throws(() => parseRouteSegments(['[slug]', '[slug]']), /parameter "slug" is repeated/);
  assert.throws(() => parseRouteSegments(['Docs']), /invalid static route segment/);
  assert.throws(() => parseRouteSegments(['con']), /invalid static route segment/);
  assert.throws(() => parseRouteSegments(['[Slug]']), /invalid static route segment/);
});

test('route ordering is deterministic and static routes beat params and catch-alls', () => {
  const manifest = precedenceFixture();
  assert.deepEqual(manifest.routes.map(({ pattern }) => pattern), [
    '/docs/guide/',
    '/docs/[slug]/',
    '/docs/[...parts]/',
  ]);

  const staticMatch = resolveRoute(manifest, '/docs/guide/');
  assert.equal(staticMatch.kind, 'page');
  assert.equal(staticMatch.route.source, 'src/app/docs/guide/page.tsx');

  const dynamicMatch = resolveRoute(manifest, '/docs/other/');
  assert.equal(dynamicMatch.kind, 'page');
  assert.deepEqual(dynamicMatch.params, { slug: 'other' });

  const catchAllMatch = resolveRoute(manifest, '/docs/guide/deep/');
  assert.equal(catchAllMatch.kind, 'page');
  assert.deepEqual(catchAllMatch.params, { parts: ['guide', 'deep'] });
});

test('same-shape parameter patterns are rejected as ambiguous', () => {
  assert.throws(() => createRouteManifest([
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'one' }]),
    route(['docs', '[name]'], 'src/app/docs/[name]/page.tsx', [{ name: 'two' }]),
  ]), /Ambiguous route patterns/);
});

test('generated paths are validated and output collisions fail before rendering', () => {
  const base = route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx');
  for (const invalid of ['../escape', 'two/segments', 'Uppercase', 'two words', '%2f', 'con', 'com1']) {
    assert.throws(() => createRouteManifest([{ ...base, staticParams: [{ slug: invalid }] }]), /lower-case URL segment/);
  }
  const catchAll = route(['docs', '[...parts]'], 'src/app/docs/[...parts]/page.tsx');
  assert.throws(() => createRouteManifest([{ ...catchAll, staticParams: [{ parts: [] }] }]), /non-empty array/);
  assert.throws(() => createRouteManifest([
    route(['docs', 'same'], 'src/app/docs/same/page.tsx'),
    route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'same' }]),
  ]), /Static output collision at "\/docs\/same\/"/);
});

test('request normalization decodes once and rejects malformed or unsafe segments', () => {
  const manifest = createRouteManifest([route(['docs', '[slug]'], 'src/app/docs/[slug]/page.tsx', [{ slug: 'one' }])]);
  const resolved = resolveRoute(manifest, '/docs/a%20b?mode=read#part');
  assert.equal(resolved.kind, 'page');
  assert.deepEqual(resolved.params, { slug: 'a b' });
  assert.equal(resolved.pathname, '/docs/a%20b/');
  assert.equal(resolved.search, '?mode=read');
  assert.equal(resolved.hash, '#part');
  assert.equal(resolved.needsRedirect, true);

  for (const invalid of ['//docs/one/', '/docs/%2e%2e/', '/docs/%2F/', '/docs/%5c/', '/docs/%ZZ/']) {
    assert.throws(() => resolveRoute(manifest, invalid), /slash|Unsafe|Malformed/);
  }
  assert.equal(resolveRoute(manifest, '/unknown/').kind, 'not-found');
});

test('manifest JSON is deterministic and separates route patterns from generated paths', () => {
  const first = precedenceFixture();
  const second = precedenceFixture();
  const serialized = serializeRouteManifest(first);
  assert.equal(serialized, serializeRouteManifest(second));
  const parsed = JSON.parse(serialized);
  assert.equal(parsed.version, 1);
  assert.ok(parsed.routes.every(({ renderMode }) => renderMode === 'static'), 'unmarked routes serialize with an explicit static default');
  assert.deepEqual(parsed.routes.map(({ pattern }) => pattern), ['/docs/guide/', '/docs/[slug]/', '/docs/[...parts]/']);
  assert.deepEqual(parsed.staticRoutes.map(({ pathname }) => pathname), ['/docs/guide/', '/docs/guide/deep/', '/docs/other/']);
  assert.equal(parsed.staticRoutes[0].output, 'docs/guide/index.html');

  const forward = route(['docs', '[category]', '[slug]'], 'src/app/docs/[category]/[slug]/page.tsx', [
    { category: 'guides', slug: 'routing' },
  ]);
  const reverse = route(['docs', '[category]', '[slug]'], 'src/app/docs/[category]/[slug]/page.tsx', [
    { slug: 'routing', category: 'guides' },
  ]);
  assert.equal(
    serializeRouteManifest(createRouteManifest([forward])),
    serializeRouteManifest(createRouteManifest([reverse])),
    'generated JSON must not depend on object property insertion order',
  );
});
