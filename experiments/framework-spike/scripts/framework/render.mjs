import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { outputFor } from './routes.mjs';

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

async function loadLayouts(vite, projectRoot, segments) {
  const layouts = [];
  for (let depth = 0; depth <= segments.length; depth += 1) {
    const relative = path.posix.join('src/app', ...segments.slice(0, depth), 'layout.tsx');
    const absolute = path.join(projectRoot, ...relative.split('/'));
    if (await fileExists(absolute)) layouts.push(await vite.ssrLoadModule(`/${relative}`));
  }
  if (layouts.length === 0) throw new Error('Every route must inherit the root src/app/layout.tsx.');
  return layouts;
}

export async function renderRoutes({ vite, routes, stylesheets, projectRoot, outputDirectory, runtime }) {
  const React = (await import(runtime === 'preact' ? 'preact/compat' : 'react')).default;
  const renderToStaticMarkup = runtime === 'preact'
    ? (await import('preact-render-to-string')).default
    : (await import('react-dom/server')).renderToStaticMarkup;
  const rootLayout = await vite.ssrLoadModule('/src/app/layout.tsx');
  for (const route of routes) {
    const metadata = typeof route.pageModule.generateMetadata === 'function'
      ? await route.pageModule.generateMetadata({ params: route.params })
      : route.pageModule.metadata ?? {};
    const title = typeof metadata.title === 'string' ? metadata.title : 'vjsRouter app spike';
    let tree = React.createElement(route.pageModule.default, { params: route.params });
    const layouts = await loadLayouts(vite, projectRoot, route.segments);
    for (const layout of layouts.slice(1).reverse()) {
      tree = React.createElement(layout.default, { children: tree });
    }
    const document = React.createElement(rootLayout.default, { children: tree, title, stylesheets });
    const html = `<!doctype html>${renderToStaticMarkup(document)}\n`;
    const target = outputFor(outputDirectory, route.segments);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html, { flag: 'wx' });
  }
}
