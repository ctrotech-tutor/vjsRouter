import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveMetadata } from './metadata.mjs';

const CLIENT_ENTRY_PLACEHOLDER = '__VJS_CLIENT_ENTRY_PLACEHOLDER__';

function outputPath(outputDirectory, relativeOutput) {
  const target = path.resolve(outputDirectory, ...relativeOutput.split('/'));
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe route output path: ${relativeOutput}`);
  }
  return target;
}

async function renderDocument({ React, renderToString, vite, route, stylesheets, islandRuntime, registeredIslandNames }) {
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
  const document = React.createElement(layoutModules[0].default, { children: tree, metadata, stylesheets });
  const islandState = { entry: CLIENT_ENTRY_PLACEHOLDER, registeredNames: registeredIslandNames, names: new Set() };
  const wrappedDocument = islandRuntime?.IslandRuntimeProvider
    ? React.createElement(islandRuntime.IslandRuntimeProvider, { state: islandState, children: document })
    : document;
  const rendered = renderToString(wrappedDocument);
  const unknownIslands = [...islandState.names].filter((name) => !registeredIslandNames.includes(name));
  if (unknownIslands.length > 0) throw new Error(`${route.source} renders unregistered client island(s): ${unknownIslands.join(', ')}.`);
  if (islandState.names.size > 0 && !rendered.includes(CLIENT_ENTRY_PLACEHOLDER)) {
    throw new Error(`${route.source} renders client islands, but its document layout must include IslandRuntimeScripts.`);
  }
  return { html: `<!doctype html>${rendered}\n`, islandNames: islandState.names };
}

export async function renderRoutes({
  vite,
  manifest,
  stylesheets,
  stylesheetsForRoute,
  notFoundStylesheets,
  registeredIslandNames = [],
  islandRuntime,
  runtime,
  outputDirectory,
}) {
  const React = (await import(runtime === 'preact' ? 'preact/compat' : 'react')).default;
  const renderToString = runtime === 'preact'
    ? (await import('preact-render-to-string')).default
    : (await import('react-dom/server')).renderToString;
  const renderedFiles = [];
  const islandNames = new Set();

  for (const route of manifest.staticRoutes) {
    const routeStylesheets = stylesheetsForRoute?.(route) ?? stylesheets;
    const result = await renderDocument({
      React,
      renderToString,
      vite,
      route,
      stylesheets: routeStylesheets,
      islandRuntime,
      registeredIslandNames,
    });
    for (const name of result.islandNames) islandNames.add(name);
    renderedFiles.push({ output: route.output, source: route.source, html: result.html });
  }

  if (manifest.notFound) {
    const { pageModule, source } = manifest.notFound;
    const rootLayoutSource = manifest.routes?.[0]?.layouts[0] ?? 'src/app/layout.tsx';
    if (!rootLayoutSource) throw new Error('The not-found document has no root layout.');
    const rootLayout = await vite.ssrLoadModule(`/${rootLayoutSource}`);
    const metadata = await resolveMetadata([
      { module: rootLayout, source: rootLayoutSource, kind: 'layout' },
      { module: pageModule, source, kind: 'page' },
    ]);
    const tree = React.createElement(pageModule.default, {});
    const document = React.createElement(rootLayout.default, { children: tree, metadata, stylesheets: notFoundStylesheets ?? stylesheets });
    const islandState = { entry: CLIENT_ENTRY_PLACEHOLDER, registeredNames: registeredIslandNames, names: new Set() };
    const wrappedDocument = islandRuntime?.IslandRuntimeProvider
      ? React.createElement(islandRuntime.IslandRuntimeProvider, { state: islandState, children: document })
      : document;
    const rendered = renderToString(wrappedDocument);
    const html = `<!doctype html>${rendered}\n`;
    const unknownIslands = [...islandState.names].filter((name) => !registeredIslandNames.includes(name));
    if (unknownIslands.length > 0) throw new Error(`${source} renders unregistered client island(s): ${unknownIslands.join(', ')}.`);
    if (islandState.names.size > 0 && !rendered.includes(CLIENT_ENTRY_PLACEHOLDER)) {
      throw new Error(`${source} renders client islands, but its document layout must include IslandRuntimeScripts.`);
    }
    for (const name of islandState.names) islandNames.add(name);
    renderedFiles.push({ output: '404.html', source, html });
  }

  const result = { files: renderedFiles, islandNames };
  if (outputDirectory) {
    if (islandNames.size > 0) throw new Error('Pass rendered routes back to the build pipeline to finalize island entry URLs.');
    await writeRenderedRoutes({ files: renderedFiles, outputDirectory });
  }
  return result;
}

export async function writeRenderedRoutes({ files, outputDirectory, clientEntry }) {
  for (const file of files) {
    const html = file.html.replaceAll(CLIENT_ENTRY_PLACEHOLDER, clientEntry ?? '');
    if (html.includes(CLIENT_ENTRY_PLACEHOLDER)) {
      throw new Error(`Could not finalize the browser entry URL for ${file.source}.`);
    }
    const target = outputPath(outputDirectory, file.output);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, html, { flag: 'wx' });
    } catch (cause) {
      if (['EEXIST', 'EISDIR', 'ENOTDIR'].includes(cause.code)) {
        throw new Error(
          `Cannot emit HTML for ${file.source} at "${file.output}": the output path conflicts with an existing public asset or directory.`,
          { cause },
        );
      }
      throw cause;
    }
  }
}
