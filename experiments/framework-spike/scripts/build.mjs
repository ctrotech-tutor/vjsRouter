import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import {
  assertNoPublicAssetCollisions,
  collectCssModuleFiles,
  collectCssModulesForSources,
  readStylesheets,
  removeCssModuleShims,
} from './framework/assets.mjs';
import { renderRoutes } from './framework/render.mjs';
import { externalStylesheetsForFramework } from './framework/cdn-stylesheets.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';
import { withStagedOutput } from './framework/output-transaction.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDirectory = path.join(projectRoot, 'src', 'app');
const runtime = process.argv.includes('--preact') ? 'preact' : 'react';
const frameworkOption = process.argv.find((argument) => argument.startsWith('--css-framework='));
const frameworkIndex = process.argv.indexOf('--css-framework');
const cssFramework = frameworkOption?.slice('--css-framework='.length)
  ?? (frameworkIndex >= 0 ? process.argv[frameworkIndex + 1] : 'none');
const supportedFrameworks = new Set(['none', 'tailwind', 'bootstrap', 'bootstrap-cdn']);
if (!supportedFrameworks.has(cssFramework)) {
  throw new Error(`Unsupported CSS framework "${cssFramework}". Choose none, tailwind, bootstrap, or bootstrap-cdn.`);
}
const outputName = runtime === 'preact' ? 'dist-preact' : 'dist';
const outputDirectory = path.join(projectRoot, cssFramework === 'none' ? outputName : `${outputName}-${cssFramework}`);
const configFile = path.join(projectRoot, runtime === 'preact' ? 'vite.preact.config.ts' : 'vite.config.ts');
const globalStylesheetSource = cssFramework === 'none' || cssFramework === 'bootstrap-cdn'
  ? 'src/app/site.css'
  : `src/styles/framework-${cssFramework}.css`;
const globalStylesheetEntry = path.join(projectRoot, ...globalStylesheetSource.split('/'));

function stylesheetsForSources(vite, sources, stylesheetAssets, externalStylesheets) {
  const moduleFiles = collectCssModulesForSources(vite, sources, projectRoot);
  const moduleStyles = moduleFiles.flatMap((source) => {
    const output = stylesheetAssets.modules.get(source);
    if (!output?.length) throw new Error(`CSS module ${source} has no emitted stylesheet in the Vite manifest.`);
    return output;
  });
  return [...externalStylesheets, ...new Set([...stylesheetAssets.global, ...moduleStyles])];
}

async function main() {
  let manifest;
  let stylesheetCount = 0;
  const externalStylesheets = await externalStylesheetsForFramework(cssFramework, projectRoot);

  await withStagedOutput(outputDirectory, async (stagingDirectory) => {
    const vite = await createServer({
      configFile,
      mode: cssFramework,
      root: projectRoot,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false },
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
        mode: cssFramework,
        root: projectRoot,
        logLevel: 'warn',
        build: {
          outDir: stagingDirectory,
          emptyOutDir: true,
          rollupOptions: { input: [globalStylesheetEntry, ...moduleStyles] },
        },
      });
      await removeCssModuleShims(stagingDirectory);
      await assertNoPublicAssetCollisions(path.join(projectRoot, 'public'), stagingDirectory);
      const stylesheetAssets = await readStylesheets(stagingDirectory, globalStylesheetSource);
      const stylesheetsByOutput = new Map(manifest.staticRoutes.map((route) => [
        route.output,
        stylesheetsForSources(vite, [...route.definition.layouts, route.source], stylesheetAssets, externalStylesheets),
      ]));
      const notFoundStylesheets = manifest.notFound
        ? stylesheetsForSources(vite, ['src/app/layout.tsx', manifest.notFound.source], stylesheetAssets, externalStylesheets)
        : [...externalStylesheets, ...stylesheetAssets.global];
      stylesheetCount = new Set([
        ...externalStylesheets.map((stylesheet) => stylesheet.href),
        ...stylesheetAssets.global,
        ...[...stylesheetAssets.modules.values()].flat(),
      ]).size;
      await renderRoutes({
        vite,
        manifest,
        stylesheets: stylesheetAssets.global,
        stylesheetsForRoute: (route) => stylesheetsByOutput.get(route.output) ?? stylesheetAssets.global,
        notFoundStylesheets,
        outputDirectory: stagingDirectory,
        runtime,
      });
    } finally {
      await vite.close();
    }
  });

  const notFoundOutput = manifest.notFound ? ' plus 404.html' : '';
  const frameworkLabel = cssFramework === 'none' ? 'plain CSS' : cssFramework;
  console.log(`Built ${manifest.staticRoutes.length} static routes${notFoundOutput}, ${stylesheetCount} stylesheet(s) with ${runtime} + ${frameworkLabel} to ${path.relative(projectRoot, outputDirectory)}/.`);
  for (const route of manifest.staticRoutes) {
    console.log(`  ${route.pathname}  ← ${route.source}`);
  }
}

await main();
