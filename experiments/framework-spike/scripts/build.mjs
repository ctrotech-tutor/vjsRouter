import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import {
  assertNoPublicAssetCollisions,
  collectCssModuleFiles,
  readStylesheets,
  removeCssModuleShims,
} from './framework/assets.mjs';
import { renderRoutes } from './framework/render.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';
import { withStagedOutput } from './framework/output-transaction.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const runtime = process.argv.includes('--preact') ? 'preact' : 'react';
const outputDirectory = path.join(projectRoot, runtime === 'preact' ? 'dist-preact' : 'dist');
const configFile = path.join(projectRoot, runtime === 'preact' ? 'vite.preact.config.ts' : 'vite.config.ts');

async function main() {
  let manifest;
  let stylesheetCount = 0;

  await withStagedOutput(outputDirectory, async (stagingDirectory) => {
    const vite = await createServer({
      configFile,
      root: projectRoot,
      appType: 'custom',
      server: { middlewareMode: true },
      logLevel: 'error',
    });
    try {
      manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
      const layoutSources = new Set(manifest.staticRoutes.flatMap((route) => route.definition.layouts));
      for (const source of layoutSources) await vite.ssrLoadModule(`/${source}`);
      const moduleStyles = collectCssModuleFiles(vite, projectRoot)
        .map((source) => path.join(projectRoot, ...source.split('/')));

      await build({
        configFile,
        root: projectRoot,
        logLevel: 'warn',
        build: {
          outDir: stagingDirectory,
          emptyOutDir: true,
          rollupOptions: { input: [path.join(appDirectory, 'site.css'), ...moduleStyles] },
        },
      });
      await removeCssModuleShims(stagingDirectory);
      await assertNoPublicAssetCollisions(path.join(projectRoot, 'public'), stagingDirectory);
      const stylesheets = await readStylesheets(stagingDirectory);
      stylesheetCount = stylesheets.length;
      await renderRoutes({ vite, manifest, stylesheets, outputDirectory: stagingDirectory, runtime });
    } finally {
      await vite.close();
    }
  });

  const notFoundOutput = manifest.notFound ? ' plus 404.html' : '';
  console.log(`Built ${manifest.staticRoutes.length} static routes${notFoundOutput}, ${stylesheetCount} stylesheet(s) with ${runtime} to ${path.relative(projectRoot, outputDirectory)}/.`);
  for (const route of manifest.staticRoutes) {
    console.log(`  ${route.pathname}  ← ${route.source}`);
  }
}

await main();
