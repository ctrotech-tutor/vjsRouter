import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { readStylesheets } from './framework/assets.mjs';
import { renderRoutes } from './framework/render.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const runtime = process.argv.includes('--preact') ? 'preact' : 'react';
const outputDirectory = path.join(projectRoot, runtime === 'preact' ? 'dist-preact' : 'dist');
const configFile = path.join(projectRoot, runtime === 'preact' ? 'vite.preact.config.ts' : 'vite.config.ts');

async function main() {
  await build({ configFile, root: projectRoot, logLevel: 'warn' });
  const vite = await createServer({
    configFile,
    root: projectRoot,
    appType: 'custom',
    server: { middlewareMode: true },
    logLevel: 'error',
  });
  try {
    const manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
    const stylesheets = await readStylesheets(outputDirectory);
    await renderRoutes({ vite, manifest, stylesheets, outputDirectory, runtime });
    console.log(`Built ${manifest.staticRoutes.length} static routes from ${manifest.routes.length} patterns and ${stylesheets.length} stylesheet(s) with ${runtime} to ${path.relative(projectRoot, outputDirectory)}/.`);
    for (const route of manifest.staticRoutes) {
      console.log(`  ${route.pathname}  ← ${route.source}`);
    }
  } finally {
    await vite.close();
  }
}

await main();
