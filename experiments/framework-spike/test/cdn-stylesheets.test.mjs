import assert from 'node:assert/strict';
import test from 'node:test';
import { validateExternalStylesheet } from '../scripts/framework/cdn-stylesheets.mjs';

const integrity = `sha384-${'A'.repeat(64)}`;

test('external stylesheet descriptors require HTTPS and SHA-384 SRI', () => {
  assert.deepEqual(validateExternalStylesheet({ href: 'https://cdn.example.test/framework.css', integrity }), {
    href: 'https://cdn.example.test/framework.css',
    integrity,
    crossOrigin: 'anonymous',
    referrerPolicy: 'no-referrer',
  });
  for (const href of [
    '/framework.css',
    'http://cdn.example.test/framework.css',
    'https://user:password@cdn.example.test/framework.css',
    'https://cdn.example.test/framework.css#fragment',
  ]) {
    assert.throws(() => validateExternalStylesheet({ href, integrity }), /HTTPS|credentials|fragment/);
  }
  for (const invalidIntegrity of [undefined, 'sha256-abc', 'sha384-too-short', `sha384-${'A'.repeat(63)}`]) {
    assert.throws(() => validateExternalStylesheet({ href: 'https://cdn.example.test/framework.css', integrity: invalidIntegrity }), /SHA-384/);
  }
});
