import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertServerOutputAvailable, enumerateStaticAssets } from '../scripts/framework/server-bundle.mjs';

test('server asset inventory keeps public HTML and server-named files but omits compiler artifacts', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjs-server-assets-'));
  try {
    await mkdir(path.join(root, 'docs'), { recursive: true });
    await mkdir(path.join(root, 'server'), { recursive: true });
    await mkdir(path.join(root, '.vite'), { recursive: true });
    await writeFile(path.join(root, 'docs', 'index.html'), '<main>generated route</main>');
    await writeFile(path.join(root, '404.html'), '<main>generated not found</main>');
    await writeFile(path.join(root, 'about.html'), '<main>public HTML asset</main>');
    await writeFile(path.join(root, 'server', 'data.txt'), 'public file in server directory');
    await writeFile(path.join(root, 'has space.txt'), 'encoded public asset');
    await writeFile(path.join(root, '.vite', 'manifest.json'), '{}');

    const assets = await enumerateStaticAssets(root, {
      staticRoutes: [{ output: 'docs/index.html' }],
      notFound: { source: 'src/app/not-found.tsx' },
    });
    assert.deepEqual(assets.map(({ pathname }) => pathname), [
      '/about.html',
      '/has%20space.txt',
      '/server/data.txt',
    ]);
    assert.equal(assets.find(({ pathname }) => pathname === '/about.html')?.contentType, 'text/html; charset=utf-8');
    assert.equal(assets.find(({ pathname }) => pathname === '/server/data.txt')?.contentType, 'text/plain; charset=utf-8');
    await assert.rejects(assertServerOutputAvailable(root), /reserved output path already exists/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('server-mode build rejects generated static routes that occupy server bundle output', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjs-server-route-collision-'));
  try {
    await assert.rejects(
      assertServerOutputAvailable(root, { staticRoutes: [{ pathname: '/server/', output: 'server/index.html' }] }),
      /static route \/server\/ writes into the reserved server\//,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
