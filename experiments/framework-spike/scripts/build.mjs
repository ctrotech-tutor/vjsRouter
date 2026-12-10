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
import { renderRoutes, writeRenderedRoutes } from './framework/render.mjs';
import { externalStylesheetsForFramework } from './framework/cdn-stylesheets.mjs';
import { normalizeBasePath } from './framework/base-path.mjs';
import { assertBrowserBundle, emitClientBundle } from './framework/client-assets.mjs';
import { discoverRouteManifest } from './framework/routes.mjs';
import { withStagedOutput } from './framework/output-transaction.mjs';
import { buildNodeServerBundle } from './framework/server-bundle.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = process.argv.includes('--preact') ? 'preact' : 'react';
const fixtureOption = process.argv.find((argument) => argument.startsWith('--fixture='));
const fixtureIndex = process.argv.indexOf('--fixture');
const fixture = fixtureOption?.slice('--fixture='.length)
  ?? (fixtureIndex >= 0 ? process.argv[fixtureIndex + 1] : '');
if (fixture && !['no-islands', 'ssr'].includes(fixture)) throw new Error(`Unsupported fixture "${fixture}".`);
const basePathOption = process.argv.find((argument) => argument.startsWith('--base-path='));
const basePathIndex = process.argv.indexOf('--base-path');
if (basePathIndex >= 0 && (!process.argv[basePathIndex + 1] || process.argv[basePathIndex + 1].startsWith('--'))) {
  throw new Error('--base-path requires a path argument.');
}
const basePathInput = basePathOption?.slice('--base-path='.length)
  ?? (basePathIndex >= 0 ? process.argv[basePathIndex + 1] : '/');
const basePath = normalizeBasePath(basePathInput);
const frameworkOption = process.argv.find((argument) => argument.startsWith('--css-framework='));
const frameworkIndex = process.argv.indexOf('--css-framework');
const cssFramework = frameworkOption?.slice('--css-framework='.length)
  ?? (frameworkIndex >= 0 ? process.argv[frameworkIndex + 1] : 'none');
const supportedFrameworks = new Set(['none', 'tailwind', 'bootstrap', 'bootstrap-cdn']);
if (!supportedFrameworks.has(cssFramework)) {
  throw new Error(`Unsupported CSS framework "${cssFramework}". Choose none, tailwind, bootstrap, or bootstrap-cdn.`);
}
const outputName = fixture === 'no-islands' ? 'dist-no-islands' : fixture === 'ssr' ? 'dist-ssr' : runtime === 'preact' ? 'dist-preact' : 'dist';
const outputSuffixes = [
  ...(fixture ? [] : cssFramework === 'none' ? [] : [cssFramework]),
  ...(basePath.segments.length === 0 ? [] : ['basepath']),
];
const outputDirectory = path.join(projectRoot, [outputName, ...outputSuffixes].join('-'));
const configFile = path.join(projectRoot, runtime === 'preact' ? 'vite.preact.config.ts' : 'vite.config.ts');
const appDirectory = fixture
  ? path.join(projectRoot, 'test', 'fixtures', fixture, 'src', 'app')
  : path.join(projectRoot, 'src', 'app');
const globalStylesheetSource = fixture
  ? `test/fixtures/${fixture}/src/app/site.css`
  : cssFramework === 'none' || cssFramework === 'bootstrap-cdn'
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
    const buildOutputDirectory = path.join(stagingDirectory, ...basePath.segments);
    const vite = await createServer({
      configFile,
      mode: cssFramework,
      base: basePath.baseUrl,
      root: projectRoot,
      appType: 'custom',
      server: { middlewareMode: true, hmr: false },
      logLevel: 'error',
    });
    try {
      manifest = await discoverRouteManifest(vite, appDirectory, projectRoot);
      if (manifest.routes.some((route) => route.renderMode === 'ssr' || route.renderMode === 'hybrid') && basePath.basePath) {
        throw new Error('Server-rendered routes currently require the root base path; use --base-path only with static builds.');
      }
      const clientRegistryModule = await vite.ssrLoadModule('/src/client/islands.ts');
      const islandRuntime = await vite.ssrLoadModule('/src/lib/island.tsx');
      const registeredIslandNames = Object.keys(clientRegistryModule.islands ?? {}).sort();
      const layoutSources = new Set(manifest.staticRoutes.flatMap((route) => route.definition.layouts));
      for (const source of layoutSources) await vite.ssrLoadModule(`/${source}`);
      const moduleStyles = collectCssModuleFiles(vite, projectRoot)
        .map((source) => path.join(projectRoot, ...source.split('/')));

      await build({
        configFile,
        mode: cssFramework,
        base: basePath.baseUrl,
        root: projectRoot,
        logLevel: 'warn',
        build: {
          outDir: buildOutputDirectory,
          emptyOutDir: true,
          rollupOptions: { input: [globalStylesheetEntry, ...moduleStyles] },
        },
      });
      await removeCssModuleShims(buildOutputDirectory);
      await assertNoPublicAssetCollisions(path.join(projectRoot, 'public'), buildOutputDirectory);
      const stylesheetAssets = await readStylesheets(buildOutputDirectory, globalStylesheetSource, basePath.baseUrl);
      const stylesheetsByOutput = new Map(manifest.staticRoutes.map((route) => [
        route.output,
        stylesheetsForSources(vite, [...route.definition.layouts, route.source], stylesheetAssets, externalStylesheets),
      ]));
      const rootLayoutSource = manifest.routes[0]?.layouts[0];
      const notFoundStylesheets = manifest.notFound && rootLayoutSource
        ? stylesheetsForSources(vite, [rootLayoutSource, manifest.notFound.source], stylesheetAssets, externalStylesheets)
        : [...externalStylesheets, ...stylesheetAssets.global];
      stylesheetCount = new Set([
        ...externalStylesheets.map((stylesheet) => stylesheet.href),
        ...stylesheetAssets.global,
        ...[...stylesheetAssets.modules.values()].flat(),
      ]).size;
      const rendered = await renderRoutes({
        vite,
        manifest,
        stylesheets: stylesheetAssets.global,
        stylesheetsForRoute: (route) => stylesheetsByOutput.get(route.output) ?? stylesheetAssets.global,
        notFoundStylesheets,
        registeredIslandNames,
        islandRuntime,
        runtime,
      });
      let browserAssets;
      if (rendered.islandNames.size > 0) {
        const clientBuild = await build({
          configFile,
          mode: cssFramework,
          base: basePath.baseUrl,
          root: projectRoot,
          logLevel: 'warn',
          build: {
            outDir: buildOutputDirectory,
            emptyOutDir: false,
            write: false,
            manifest: false,
            rollupOptions: { input: path.join(projectRoot, 'src', 'client', 'entry.tsx') },
          },
        });
        assertBrowserBundle(clientBuild, projectRoot);
        browserAssets = await emitClientBundle(clientBuild, {
          projectRoot,
          outputDirectory: buildOutputDirectory,
          publicDirectory: path.join(projectRoot, 'public'),
          baseUrl: basePath.baseUrl,
        });
      }
      if (!browserAssets && rendered.islandNames.size > 0) {
        throw new Error('The rendered site has client islands but no browser bundle was emitted.');
      }
      await writeRenderedRoutes({
        files: rendered.files,
        outputDirectory: buildOutputDirectory,
        clientEntry: browserAssets?.scriptUrl,
      });
      const ssrRoutes = manifest.routes.filter((route) => route.renderMode === 'ssr' || route.renderMode === 'hybrid');
      if (ssrRoutes.length > 0) {
        const routeStylesheets = new Map(ssrRoutes.map((route) => [
          route.source,
          stylesheetsForSources(vite, [...route.layouts, route.source], stylesheetAssets, externalStylesheets),
        ]));
        const serverBundle = await buildNodeServerBundle({
          configFile,
          projectRoot,
          stagingDirectory,
          outputDirectory: buildOutputDirectory,
          manifest,
          routeStylesheets,
        });
        console.log(`Server bundle: ${path.relative(projectRoot, serverBundle.serverDirectory)}/ (${serverBundle.staticAssetCount} static asset(s)).`);
      }
      if (browserAssets) {
        const sizes = browserAssets.chunks.map((chunk) => `${path.basename(chunk.file)} ${chunk.raw} B/${chunk.gzip} B gzip`).join(', ');
        console.log(`Client chunks: ${sizes}; aggregate ${browserAssets.totals.raw} B raw / ${browserAssets.totals.gzip} B gzip / ${browserAssets.totals.brotli} B Brotli.`);
      } else {
        console.log('Client chunks: none (no rendered islands).');
      }
    } finally {
      await vite.close();
    }
  });

  const notFoundOutput = manifest.notFound ? ' plus 404.html' : '';
  const frameworkLabel = cssFramework === 'none' ? 'plain CSS' : cssFramework;
  const basePathLabel = basePath.basePath ? ` at ${basePath.basePath}` : '';
  console.log(`Built ${manifest.staticRoutes.length} static routes${notFoundOutput}, ${stylesheetCount} stylesheet(s) with ${runtime} + ${frameworkLabel}${basePathLabel} to ${path.relative(projectRoot, outputDirectory)}/.`);
  for (const route of manifest.staticRoutes) {
    console.log(`  ${route.pathname}  ← ${route.source}`);
  }
}

await main();
