import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveMetadata } from './metadata.mjs';

function outputPath(outputDirectory, relativeOutput) {
  const target = path.resolve(outputDirectory, ...relativeOutput.split('/'));
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe route output path: ${relativeOutput}`);
  }
  return target;
}

async function writeGeneratedHtml(outputDirectory, relativeOutput, html, source) {
  const target = outputPath(outputDirectory, relativeOutput);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html, { flag: 'wx' });
  } catch (cause) {
    if (['EEXIST', 'EISDIR', 'ENOTDIR'].includes(cause.code)) {
      throw new Error(
        `Cannot emit HTML for ${source} at \"${relativeOutput}\": the output path conflicts with an existing public asset or directory.`,
        { cause },
      );
    }
    throw cause;
  }
}

export async function renderRoutes({
  vite,
  manifest,
  stylesheets,
  stylesheetsForRoute,
  notFoundStylesheets,
  clientEntry,
  registeredIslandNames = [],
  islandRuntime,
  outputDirectory,
  runtime,
}) {
  const React = (await import(runtime === 'preact' ? 'preact/compat' : 'react')).default;
  const renderToString = runtime === 'preact'
    ? (await import('preact-render-to-string')).default
    : (await import('react-dom/server')).renderToString;

  for (const route of manifest.staticRoutes) {
    const definition = route.definition;
    const layoutModules = await Promise.all(definition.layouts.map((source) => vite.ssrLoadModule(`/${source}`)));
    const contributions = definition.layouts.map((source, index) => ({
      module: layoutModules[index],
      source,
      kind: 'layout',
    }));
    contributions.push({ module: definition.pageModule, source: route.source, kind: 'page' });
    const metadata = await resolveMetadata(contributions, { params: route.params });
    let tree = React.createElement(definition.pageModule.default, { params: route.params });
    for (const layout of layoutModules.slice(1).reverse()) {
      tree = React.createElement(layout.default, { children: tree });
    }
    const routeStylesheets = stylesheetsForRoute?.(route) ?? stylesheets;
    const document = React.createElement(layoutModules[0].default, { children: tree, metadata, stylesheets: routeStylesheets });
    const islandState = { entry: clientEntry, registeredNames: registeredIslandNames, names: new Set() };
    const wrappedDocument = islandRuntime?.IslandRuntimeProvider
      ? React.createElement(islandRuntime.IslandRuntimeProvider, { state: islandState, children: document })
      : document;
    const rendered = renderToString(wrappedDocument);
    const unknownIslands = [...islandState.names].filter((name) => !registeredIslandNames.includes(name));
    if (unknownIslands.length > 0) throw new Error(`${route.source} renders unregistered client island(s): ${unknownIslands.join(', ')}.`);
    if (islandState.names.size > 0 && !clientEntry) throw new Error(`${route.source} renders client islands but no browser entry was built.`);
    const html = `<!doctype html>${rendered}\n`;
    await writeGeneratedHtml(outputDirectory, route.output, html, route.source);
  }

  if (manifest.notFound) {
    const { pageModule, source } = manifest.notFound;
    const rootLayoutSource = 'src/app/layout.tsx';
    const rootLayout = await vite.ssrLoadModule(`/${rootLayoutSource}`);
    const metadata = await resolveMetadata([
      { module: rootLayout, source: rootLayoutSource, kind: 'layout' },
      { module: pageModule, source, kind: 'page' },
    ]);
    const tree = React.createElement(pageModule.default, {});
    const document = React.createElement(rootLayout.default, { children: tree, metadata, stylesheets: notFoundStylesheets ?? stylesheets });
    const islandState = { entry: clientEntry, registeredNames: registeredIslandNames, names: new Set() };
    const wrappedDocument = islandRuntime?.IslandRuntimeProvider
      ? React.createElement(islandRuntime.IslandRuntimeProvider, { state: islandState, children: document })
      : document;
    const html = `<!doctype html>${renderToString(wrappedDocument)}\n`;
    await writeGeneratedHtml(outputDirectory, '404.html', html, source);
  }
}
