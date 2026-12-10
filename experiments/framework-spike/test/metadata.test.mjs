import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveMetadata } from '../scripts/framework/metadata.mjs';

const layer = (metadata, source, kind = 'layout') => ({ module: { metadata }, source, kind });

test('merges layout and page metadata field-by-field with the nearest title template', async () => {
  const result = await resolveMetadata([
    layer({
      title: 'vjsRouter',
      titleTemplate: '%s | Site',
      description: 'Root description',
      canonical: 'https://example.test/',
      lang: 'en-us',
      openGraph: { siteName: 'vjsRouter', type: 'website' },
    }, 'src/app/layout.tsx'),
    layer({
      titleTemplate: '%s | Docs',
      description: 'Docs description',
      openGraph: { siteName: 'vjsRouter Docs' },
    }, 'src/app/docs/layout.tsx'),
    layer({
      titleTemplate: '%s | Guide',
      openGraph: { type: 'article' },
    }, 'src/app/docs/[slug]/layout.tsx'),
    {
      module: {
        async generateMetadata({ params }) {
          assert.deepEqual(params, { slug: 'routing' });
          return {
            title: 'Routing',
            description: 'Page description',
            canonical: 'https://example.test/docs/routing/',
            openGraph: { description: 'Social description' },
          };
        },
      },
      source: 'src/app/docs/[slug]/page.tsx',
      kind: 'page',
    },
  ], { params: { slug: 'routing' } });

  assert.deepEqual(result, {
    title: 'Routing | Guide',
    description: 'Page description',
    canonical: 'https://example.test/docs/routing/',
    lang: 'en-US',
    openGraph: {
      siteName: 'vjsRouter Docs',
      type: 'article',
      description: 'Social description',
      title: 'Routing | Guide',
      url: 'https://example.test/docs/routing/',
    },
  });
});

test('a layout title is its own default and is not wrapped by its own template', async () => {
  const result = await resolveMetadata([
    layer({ title: 'Brand', titleTemplate: '%s | Brand' }, 'src/app/layout.tsx'),
  ]);
  assert.equal(result.title, 'Brand');
  assert.equal(result.openGraph.title, 'Brand');
});

test('nearest applicable template applies to a deeper title and later scalar values win', async () => {
  const result = await resolveMetadata([
    layer({ title: 'Brand', titleTemplate: '%s | Brand', description: 'Root' }, 'src/app/layout.tsx'),
    layer({ titleTemplate: '%s | Docs', description: 'Docs' }, 'src/app/docs/layout.tsx'),
    layer({ title: 'Docs home', description: 'Page' }, 'src/app/docs/page.tsx', 'page'),
  ]);
  assert.equal(result.title, 'Docs home | Docs');
  assert.equal(result.description, 'Page');
  assert.equal(result.openGraph.description, 'Page');
});

test('rejects malformed, unsafe, and ambiguous metadata with the exporting module path', async () => {
  const invalidCases = [
    [{ title: 12 }, /field "title" must be a non-empty string/],
    [{ titleTemplate: '%s %s' }, /exactly one %s placeholder/],
    [{ description: 'line one\nline two' }, /without control characters/],
    [{ canonical: 'javascript:alert(1)' }, /absolute HTTP\(S\) URL/],
    [{ canonical: 'https://user:pass@example.test/' }, /without credentials or fragments/],
    [{ lang: 'not a language' }, /BCP 47 language-tag syntax/],
    [{ openGraph: { images: ['https://example.test/image.png'] } }, /unsupported openGraph field/],
    [{ extra: true }, /unsupported metadata field/],
  ];

  for (const [metadata, message] of invalidCases) {
    await assert.rejects(
      resolveMetadata([layer(metadata, 'src/app/docs/layout.tsx')]),
      (error) => error.message.startsWith('src/app/docs/layout.tsx:') && message.test(error.message),
    );
  }

  await assert.rejects(
    resolveMetadata([layer({ titleTemplate: '%s | Page' }, 'src/app/page.tsx', 'page')]),
    /titleTemplate is only supported in layout metadata/,
  );
});

test('rejects a module that exports both metadata and generateMetadata', async () => {
  await assert.rejects(resolveMetadata([{
    module: { metadata: { title: 'Static' }, generateMetadata: () => ({ title: 'Dynamic' }) },
    source: 'src/app/page.tsx',
    kind: 'page',
  }]), /export either metadata or generateMetadata\(\), not both/);
});

test('requires metadata generators to live on page modules', async () => {
  await assert.rejects(resolveMetadata([{
    module: { generateMetadata: () => ({ title: 'Dynamic layout' }) },
    source: 'src/app/docs/layout.tsx',
    kind: 'layout',
  }]), /generateMetadata\(\) is only supported in page modules/);
});

test('wraps metadata-generator failures with the route module path and original cause', async () => {
  const cause = new Error('content source unavailable');
  await assert.rejects(resolveMetadata([{
    module: { generateMetadata: async () => { throw cause; } },
    source: 'src/app/docs/[slug]/page.tsx',
    kind: 'page',
  }]), (error) => error.message === 'src/app/docs/[slug]/page.tsx: generateMetadata() failed.' && error.cause === cause);
});

test('defaults Open Graph title, description, and URL from the resolved document metadata', async () => {
  const result = await resolveMetadata([
    layer({ title: 'Site', titleTemplate: '%s | Brand', description: 'Inherited description' }, 'src/app/layout.tsx'),
    {
      module: { metadata: { title: 'Page', canonical: 'https://example.test/page/' } },
      source: 'src/app/page.tsx',
      kind: 'page',
    },
  ]);
  assert.equal(result.title, 'Page | Brand');
  assert.equal(result.openGraph.title, 'Page | Brand');
  assert.equal(result.openGraph.description, 'Inherited description');
  assert.equal(result.openGraph.url, 'https://example.test/page/');
});
