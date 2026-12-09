import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

function outputPath(outputDirectory, relativeOutput) {
  const target = path.resolve(outputDirectory, ...relativeOutput.split('/'));
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe route output path: ${relativeOutput}`);
  }
  return target;
}

export async function renderRoutes({ vite, manifest, stylesheets, outputDirectory, runtime }) {
  const React = (await import(runtime === 'preact' ? 'preact/compat' : 'react')).default;
  const renderToStaticMarkup = runtime === 'preact'
    ? (await import('preact-render-to-string')).default
    : (await import('react-dom/server')).renderToStaticMarkup;

  for (const route of manifest.staticRoutes) {
    const definition = route.definition;
    const metadata = typeof definition.pageModule.generateMetadata === 'function'
      ? await definition.pageModule.generateMetadata({ params: route.params })
      : definition.pageModule.metadata ?? {};
    const title = typeof metadata.title === 'string' ? metadata.title : 'vjsRouter app spike';
    let tree = React.createElement(definition.pageModule.default, { params: route.params });
    const layoutModules = await Promise.all(definition.layouts.map((source) => vite.ssrLoadModule(`/${source}`)));
    for (const layout of layoutModules.slice(1).reverse()) {
      tree = React.createElement(layout.default, { children: tree });
    }
    const document = React.createElement(layoutModules[0].default, { children: tree, title, stylesheets });
    const html = `<!doctype html>${renderToStaticMarkup(document)}\n`;
    const target = outputPath(outputDirectory, route.output);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html, { flag: 'wx' });
  }
}
