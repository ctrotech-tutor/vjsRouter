import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { readStylesheets } from './framework/assets.mjs';
import { renderRoutes } from './framework/render.mjs';
import { expandRoutes } from './framework/routes.mjs';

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
    const routes = await expandRoutes(vite, appDirectory, projectRoot);
    const stylesheets = await readStylesheets(outputDirectory);
    await renderRoutes({ vite, routes, stylesheets, projectRoot, outputDirectory, runtime });
    console.log(`Built ${routes.length} static routes and ${stylesheets.length} stylesheet(s) with ${runtime} to ${path.relative(projectRoot, outputDirectory)}/.`);
    for (const route of routes) {
      console.log(`  /${route.segments.length ? `${route.segments.join('/')}/` : ''}  ← ${route.page.source}`);
    }
  } finally {
    await vite.close();
  }
}

await main();
