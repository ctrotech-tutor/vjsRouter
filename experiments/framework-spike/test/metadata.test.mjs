import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRouteMetadata } from '../scripts/framework/metadata.mjs';

test('merges metadata root-to-leaf by field and lets generated values override same-module static values', async () => {
  const metadata = await resolveRouteMetadata([
    { source: 'src/app/layout.tsx', module: { metadata: { title: 'Root title', description: 'Root description' } } },
    { source: 'src/app/docs/layout.tsx', module: { metadata: { description: 'Docs description' } } },
    {
      source: 'src/app/docs/[slug]/page.tsx',
      module: {
        metadata: { title: 'Static title' },
        async generateMetadata({ params }) {
          assert.deepEqual(params, { slug: 'guides' });
          return { title: `Generated ${params.slug}` };
        },
      },
    },
  ], { slug: 'guides' });

  assert.deepEqual(metadata, {
    title: 'Generated guides',
    description: 'Docs description',
  });
});

test('uses static metadata when a layer does not generate overrides and supplies root defaults', async () => {
  assert.deepEqual(await resolveRouteMetadata([
    { source: 'src/app/layout.tsx', module: {} },
    { source: 'src/app/page.tsx', module: { metadata: { title: 'Home title' } } },
  ], {}), {
    title: 'Home title',
    description: 'A small TSX app generated as static HTML.',
  });
});

test('rejects malformed metadata objects, unsupported keys, empty values, and non-function generators', async () => {
  const symbolMetadata = { title: 'Home' };
  symbolMetadata[Symbol('hidden')] = 'not supported';
  const hiddenMetadata = { title: 'Home' };
  Object.defineProperty(hiddenMetadata, 'hidden', { value: 'not supported' });
  const invalid = [
    { module: { metadata: null }, message: /metadata must be a plain object/ },
    { module: { metadata: { openGraph: {} } }, message: /unsupported metadata field "openGraph"/ },
    { module: { metadata: symbolMetadata }, message: /unsupported metadata field "Symbol\(hidden\)"/ },
    { module: { metadata: hiddenMetadata }, message: /unsupported metadata field "hidden"/ },
    { module: { metadata: { title: '  ' } }, message: /must be a non-empty string/ },
    { module: { generateMetadata: {} }, message: /generateMetadata must be a function/ },
    { module: { generateMetadata: () => undefined }, message: /generateMetadata\(\) result must be a plain object/ },
  ];
  for (const { module, message } of invalid) {
    await assert.rejects(resolveRouteMetadata([{ source: 'src/app/page.tsx', module }], {}), message);
  }
});

test('wraps generated metadata exceptions with their source path and cause', async () => {
  const cause = new Error('metadata source unavailable');
  await assert.rejects(
    resolveRouteMetadata([{
      source: 'src/app/docs/page.tsx',
      module: { generateMetadata() { throw cause; } },
    }], {}),
    (error) => error.message.includes('src/app/docs/page.tsx')
      && error.message.includes('generateMetadata() failed')
      && error.cause === cause,
  );
});
