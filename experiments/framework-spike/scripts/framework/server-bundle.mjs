import { lstat, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';
import { serializeRouteManifest } from './route-graph.mjs';
import { startScriptSource } from './server-start-script.mjs';

const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.json', 'application/json; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.pdf', 'application/pdf'],
]);

function moduleSpecifier(fromFile, sourceFile) {
  let relative = path.relative(path.dirname(fromFile), sourceFile).split(path.sep).join('/');
  if (!relative.startsWith('.')) relative = `./${relative}`;
  return relative;
}

export async function assertServerOutputAvailable(outputDirectory, manifest) {
  const conflictingRoute = manifest?.staticRoutes?.find((route) =>
    typeof route.output === 'string' && (route.output === 'server' || route.output.startsWith('server/')),
  );
  if (conflictingRoute) {
    throw new Error(`Cannot emit the SSR bundle because static route ${conflictingRoute.pathname} writes into the reserved server/ output directory. Rename that route or use static-only output.`);
  }
  const serverDirectory = path.join(outputDirectory, 'server');
  try {
    await lstat(serverDirectory);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw error;
  }
  throw new Error(`Cannot emit the SSR bundle because the reserved output path already exists: ${serverDirectory}. Move the public server/ asset directory or use static-only output.`);
}

export async function enumerateStaticAssets(staticDirectory, manifest) {
  const assets = [];
  const excludedOutputs = new Set(manifest.staticRoutes.map((route) => route.output));
  if (manifest.notFound) excludedOutputs.add('404.html');
  async function visit(directory, relativeDirectory = '') {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'));
    for (const entry of entries) {
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`Symlink found in generated server output: ${relative}`);
      if (entry.isDirectory()) {
        if (entry.name === '.vite') continue;
        await visit(path.join(directory, entry.name), relative);
        continue;
      }
      if (!entry.isFile() || entry.name.endsWith('.map') || excludedOutputs.has(relative)) continue;
      const contentType = contentTypes.get(path.extname(entry.name).toLowerCase()) ?? 'application/octet-stream';
      const pathname = `/${relative.split('/').map(encodeURIComponent).join('/')}`;
      assets.push({ pathname, output: relative, contentType });
    }
  }
  await visit(staticDirectory);
  return assets.sort((left, right) => left.pathname.localeCompare(right.pathname, 'en'));
}

function serverEntrySource({ entryFile, projectRoot, manifest, staticAssets, routeStylesheets }) {
  const ssrRoutes = manifest.routes.filter((route) => route.renderMode === 'ssr' || route.renderMode === 'hybrid');
  if (ssrRoutes.length === 0) throw new Error('Cannot emit a server bundle without an SSR route.');

  const imports = [
    `import React from 'react';`,
    `import { renderToString } from 'react-dom/server';`,
    `import { resolveMetadata } from '${moduleSpecifier(entryFile, path.join(projectRoot, 'scripts/framework/metadata.mjs'))}';`,
    `import { IslandRuntimeProvider } from '${moduleSpecifier(entryFile, path.join(projectRoot, 'src/lib/island.tsx'))}';`,
    `import { startNodeRuntime } from '${moduleSpecifier(entryFile, path.join(projectRoot, 'scripts/framework/server-runtime.mjs'))}';`,
    `import path from 'node:path';`,
    `import { fileURLToPath } from 'node:url';`,
  ];
  const importedModules = new Map();
  let nextBinding = 0;
  const routes = ssrRoutes.map((route) => {
    const pageBinding = `PageModule${nextBinding++}`;
    imports.push(`import * as ${pageBinding} from '${moduleSpecifier(entryFile, path.join(projectRoot, ...route.source.split('/')))}';`);
    const layoutBindings = route.layouts.map((source) => {
      if (!importedModules.has(source)) {
        const binding = `LayoutModule${nextBinding++}`;
        imports.push(`import * as ${binding} from '${moduleSpecifier(entryFile, path.join(projectRoot, ...source.split('/')))}';`);
        importedModules.set(source, binding);
      }
      return importedModules.get(source);
    });
    return {
      source: route.source,
      pageBinding,
      layoutBindings,
      stylesheets: routeStylesheets.get(route.source) ?? [],
    };
  });

  const routeDescriptors = JSON.parse(serializeRouteManifest(manifest));
  const manifestLiteral = JSON.stringify({
    ...routeDescriptors,
    staticAssets,
    notFound: manifest.notFound ? { output: '404.html' } : null,
  });
  const routeRecords = routes.map(({ source, pageBinding, layoutBindings, stylesheets }) => `  [${JSON.stringify(source)}, {
    pageModule: ${pageBinding},
    layoutModules: [${layoutBindings.join(', ')}],
    stylesheets: ${JSON.stringify(stylesheets)},
  }]`).join(',\n');

  return `${imports.join('\n')}

const manifest = ${manifestLiteral};
const serverRouteModules = new Map([
${routeRecords}
]);

export { manifest };

export async function renderRoute({ route, params }) {
  const modules = serverRouteModules.get(route.source);
  if (!modules) throw new Error('No compiled SSR module is registered for ' + route.source);
  if (typeof modules.pageModule.isNotFound === 'function') {
    const notFound = await modules.pageModule.isNotFound({ params });
    if (typeof notFound !== 'boolean') {
      throw new TypeError(route.source + ': isNotFound({ params }) must resolve to a boolean.');
    }
    if (notFound) return null;
  }
  const contributions = modules.layoutModules.map((module, index) => ({
    module,
    source: route.layouts[index],
    kind: 'layout',
  }));
  contributions.push({ module: modules.pageModule, source: route.source, kind: 'page' });
  const metadata = await resolveMetadata(contributions, { params });
  let tree = React.createElement(modules.pageModule.default, { params });
  for (const layout of modules.layoutModules.slice(1).reverse()) {
    tree = React.createElement(layout.default, { children: tree });
  }
  const document = React.createElement(modules.layoutModules[0].default, {
    children: tree,
    metadata,
    stylesheets: modules.stylesheets,
  });
  const islandState = { entry: '', registeredNames: [], names: new Set(), serverOnly: true };
  const rendered = renderToString(React.createElement(IslandRuntimeProvider, { state: islandState, children: document }));
  if (islandState.names.size > 0) {
    throw new Error('SSR route ' + route.source + ' rendered client islands; SSR-island hydration is not implemented.');
  }
  return '<!doctype html>' + rendered + '\\n';
}

export async function startNodeServer({ host = '127.0.0.1', port = 3000, logger = console } = {}) {
  return startNodeRuntime({
    manifest,
    renderRoute,
    host,
    port,
    logger,
    staticDirectory: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  });
}
`;
}

export async function buildNodeServerBundle({
  configFile,
  projectRoot,
  stagingDirectory,
  outputDirectory,
  manifest,
  routeStylesheets,
}) {
  await assertServerOutputAvailable(outputDirectory, manifest);
  const staticAssets = await enumerateStaticAssets(outputDirectory, manifest);
  const entryFile = path.join(stagingDirectory, 'server-entry.generated.mjs');
  await writeFile(entryFile, serverEntrySource({ entryFile, projectRoot, manifest, staticAssets, routeStylesheets }));
  const serverDirectory = path.join(outputDirectory, 'server');

  await build({
    configFile,
    root: projectRoot,
    logLevel: 'warn',
    publicDir: false,
    ssr: { noExternal: ['react', 'react-dom'] },
    build: {
      ssr: entryFile,
      outDir: serverDirectory,
      emptyOutDir: true,
      copyPublicDir: false,
      manifest: false,
      sourcemap: false,
      rollupOptions: {
        output: {
          format: 'es',
          entryFileNames: 'entry.mjs',
          chunkFileNames: 'chunks/[name]-[hash].mjs',
        },
      },
    },
  });
  await writeFile(path.join(serverDirectory, 'start.mjs'), startScriptSource);
  return { serverDirectory, staticAssetCount: staticAssets.length };
}
