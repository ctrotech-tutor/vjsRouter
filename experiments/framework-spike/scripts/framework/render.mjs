import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isComponentType } from './component-type.mjs';
import { resolveRouteMetadata } from './metadata.mjs';
import { outputFor } from './route-graph.mjs';

async function renderDocument({ React, renderToStaticMarkup, vite, stylesheets, pageSource, pageModule, params, layoutSources, renderPath }) {
  if (!isComponentType(pageModule.default)) {
    throw new Error(`${pageSource}: page module must have a default component export.`);
  }
  const layouts = [];
  for (const source of layoutSources) {
    const module = await vite.ssrLoadModule(`/${source}`);
    if (!isComponentType(module.default)) {
      throw new Error(`${source}: layout.tsx must have a default component export.`);
    }
    layouts.push({ source, module });
  }
  const metadata = await resolveRouteMetadata([
    ...layouts,
    { source: pageSource, module: pageModule },
  ], params);
  let tree = React.createElement(pageModule.default, { params });
  for (const { module } of layouts.slice(1).reverse()) {
    tree = React.createElement(module.default, { children: tree });
  }
  const rootLayout = layouts[0]?.module;
  if (!rootLayout) throw new Error(`${pageSource}: route has no root layout module.`);
  const document = React.createElement(rootLayout.default, {
    children: tree,
    title: metadata.title,
    description: metadata.description,
    stylesheets,
  });
  try {
    return `<!doctype html>${renderToStaticMarkup(document)}\n`;
  } catch (cause) {
    throw new Error(`${pageSource}: static rendering failed for ${renderPath}.`, { cause });
  }
}

export async function renderRoutes({ vite, routes, notFound, stylesheets, outputDirectory, runtime }) {
  const React = (await import(runtime === 'preact' ? 'preact/compat' : 'react')).default;
  const renderToStaticMarkup = runtime === 'preact'
    ? (await import('preact-render-to-string')).default
    : (await import('react-dom/server')).renderToStaticMarkup;

  for (const route of routes) {
    const html = await renderDocument({
      React,
      renderToStaticMarkup,
      vite,
      stylesheets,
      pageSource: route.source,
      pageModule: route.pageModule,
      params: route.params,
      layoutSources: route.layouts,
      renderPath: route.pathname,
    });
    const target = outputFor(outputDirectory, route.segments);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html, { flag: 'wx' });
  }

  if (notFound) {
    const html = await renderDocument({
      React,
      renderToStaticMarkup,
      vite,
      stylesheets,
      pageSource: notFound.source,
      pageModule: notFound.module,
      params: {},
      layoutSources: notFound.layouts,
      renderPath: '/404.html',
    });
    await writeFile(path.join(outputDirectory, '404.html'), html, { flag: 'wx' });
  }
}
