import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';
import { discoverRouteManifest } from '../scripts/framework/routes.mjs';

async function fixture(pageSource, rootPageSource = 'export default function Home() { return null; }') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjs-route-metadata-'));
  const app = path.join(root, 'src', 'app');
  await mkdir(path.join(app, 'docs', '[slug]'), { recursive: true });
  await writeFile(path.join(app, 'layout.tsx'), 'export default function Layout({ children }) { return children; }');
  await writeFile(path.join(app, 'page.tsx'), rootPageSource);
  await writeFile(path.join(app, 'docs', '[slug]', 'page.tsx'), pageSource);
  const vite = await createServer({
    configFile: false,
    root,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false },
    logLevel: 'silent',
  });
  try {
    return await discoverRouteManifest(vite, app, root);
  } finally {
    await vite.close();
    await rm(root, { recursive: true, force: true });
  }
}

test('route render mode defaults to static and serializes explicit route modes', async () => {
  const manifest = await fixture("export const renderMode = 'ssr'; export default function Page() { return null; }");
  const home = manifest.routes.find((route) => route.pattern === '/');
  const dynamic = manifest.routes.find((route) => route.pattern === '/docs/[slug]/');
  assert.equal(home.renderMode, 'static');
  assert.equal(dynamic.renderMode, 'ssr');
  assert.deepEqual(manifest.staticRoutes.map(({ pathname }) => pathname), ['/']);
});

test('hybrid routes prerender declared params while retaining explicit fallback mode', async () => {
  const manifest = await fixture("export const renderMode = 'hybrid'; export function generateStaticParams() { return [{ slug: 'popular' }, { slug: 'pinned' }]; } export default function Page() { return null; }");
  const hybrid = manifest.routes.find((route) => route.pattern === '/docs/[slug]/');
  assert.equal(hybrid.renderMode, 'hybrid');
  assert.deepEqual(manifest.staticRoutes.map(({ pathname }) => pathname), ['/', '/docs/pinned/', '/docs/popular/']);
});

test('rejects unsupported render metadata and invalid SSR/hybrid route declarations', async () => {
  await assert.rejects(
    fixture("export const renderMode = 'client'; export default function Page() { return null; }") ,
    /renderMode must be "static", "ssr", or "hybrid"/,
  );
  await assert.rejects(
    fixture('export const renderMode = null; export default function Page() { return null; }') ,
    /renderMode must be "static", "ssr", or "hybrid"/,
  );
  await assert.rejects(
    fixture("export const renderMode = 'ssr'; export function generateStaticParams() { return [{ slug: 'one' }]; } export default function Page() { return null; }") ,
    /SSR-only routes cannot export generateStaticParams/,
  );
  await assert.rejects(
    fixture("export const renderMode = 'hybrid'; export default function Page() { return null; }") ,
    /must export generateStaticParams\(\) for static or hybrid output/,
  );
  await assert.rejects(
    fixture("export const renderMode = 'hybrid'; export function generateStaticParams() { return [{ slug: 'one' }]; } export const isNotFound = true; export default function Page() { return null; }") ,
    /isNotFound must be a function when exported/,
  );
  await assert.rejects(
    fixture("export function isNotFound() { return false; } export default function Page() { return null; }") ,
    /isNotFound is only supported for routes with renderMode "ssr" or "hybrid"/,
  );
  await assert.rejects(
    fixture("export function generateStaticParams() { return [{ slug: 'one' }]; } export default function DynamicPage() { return null; }", "export const renderMode = 'ssr'; export default function Home() { return null; }") ,
    /renderMode "ssr" requires a dynamic route segment/,
  );
});
