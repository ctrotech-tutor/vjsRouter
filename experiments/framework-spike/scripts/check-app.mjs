import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { isComponentType } from './framework/component-type.mjs';
import { resolveRouteMetadata } from './framework/metadata.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const configFile = path.join(projectRoot, 'vite.config.ts');

async function validateMetadata(vite, { source, module, layouts, params }) {
  const entries = [];
  for (const layoutSource of layouts) {
    const layoutModule = await vite.ssrLoadModule(`/${layoutSource}`);
    if (!isComponentType(layoutModule.default)) {
      throw new Error(`${layoutSource}: layout.tsx must have a default component export.`);
    }
    entries.push({ source: layoutSource, module: layoutModule });
  }
  entries.push({ source, module });
  await resolveRouteMetadata(entries, params);
}

const vite = await createServer({
  configFile,
  root: projectRoot,
  appType: 'custom',
  server: { middlewareMode: true },
  logLevel: 'error',
});
try {
  const manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
  for (const route of manifest.staticRoutes) {
    await validateMetadata(vite, {
      source: route.source,
      module: route.pageModule,
      layouts: route.layouts,
      params: route.params,
    });
  }
  await validateMetadata(vite, {
    source: manifest.notFound.source,
    module: manifest.notFound.module,
    layouts: manifest.notFound.layouts,
    params: {},
  });
  console.log(`Checked ${manifest.staticRoutes.length} generated app routes, metadata, and the root 404 view.`);
} finally {
  await vite.close();
}
