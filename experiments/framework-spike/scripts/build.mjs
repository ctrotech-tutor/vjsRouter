import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import { readStylesheets } from './framework/assets.mjs';
import { withStagedOutput } from './framework/build-output.mjs';
import { renderRoutes } from './framework/render.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const runtime = process.argv.includes('--preact') ? 'preact' : 'react';
const outputDirectory = path.join(projectRoot, runtime === 'preact' ? 'dist-preact' : 'dist');
const configFile = path.join(projectRoot, runtime === 'preact' ? 'vite.preact.config.ts' : 'vite.config.ts');

async function main() {
  let manifest;
  let stylesheetCount = 0;
  await withStagedOutput(outputDirectory, async (stagingDirectory) => {
    await build({
      configFile,
      root: projectRoot,
      logLevel: 'warn',
      build: { outDir: stagingDirectory, emptyOutDir: true },
    });
    const vite = await createServer({
      configFile,
      root: projectRoot,
      appType: 'custom',
      server: { middlewareMode: true },
      logLevel: 'error',
    });
    try {
      manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
      const stylesheets = await readStylesheets(stagingDirectory);
      stylesheetCount = stylesheets.length;
      await renderRoutes({
        vite,
        routes: manifest.staticRoutes,
        notFound: manifest.notFound,
        stylesheets,
        outputDirectory: stagingDirectory,
        runtime,
      });
    } finally {
      await vite.close();
    }
  });

  console.log(`Built ${manifest.staticRoutes.length} static routes, a 404 artifact, and ${stylesheetCount} stylesheet(s) with ${runtime} to ${path.relative(projectRoot, outputDirectory)}/.`);
  for (const route of manifest.staticRoutes) {
    console.log(`  /${route.segments.length ? `${route.segments.join('/')}/` : ''}  ← ${route.source}`);
  }
}

await main();
