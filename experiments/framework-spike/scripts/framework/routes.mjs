import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isComponentType } from './component-type.mjs';
import { createRouteManifest, orderRouteDefinitions, parseRouteSegments } from './route-graph.mjs';

const referencedAssetExtensions = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.woff', '.woff2', '.ttf', '.otf']);

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sourcePath(projectRoot, absolute) {
  return path.relative(projectRoot, absolute).split(path.sep).join('/');
}

async function assertSafeAppDirectory(projectRoot, appDirectory) {
  if (!path.isAbsolute(projectRoot) || !path.isAbsolute(appDirectory)) {
    throw new TypeError('projectRoot and appDirectory must be absolute paths.');
  }
  const root = path.resolve(projectRoot);
  const app = path.resolve(appDirectory);
  const relative = path.relative(root, app);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('appDirectory must be a child directory of projectRoot.');
  }

  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    let info;
    try {
      info = await lstat(current);
    } catch (cause) {
      throw new Error(`Unable to inspect app source path ${sourcePath(root, current)}.`, { cause });
    }
    if (info.isSymbolicLink()) {
      throw new Error(`Symlinks are not allowed in app source: ${sourcePath(root, current)}`);
    }
    if (!info.isDirectory()) {
      throw new Error(`App source path is not a directory: ${sourcePath(root, current)}`);
    }
  }
  return { root, app };
}

async function visit({ projectRoot, directory, rawSegments, inheritedLayouts, definitions, specialFiles }) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => compare(left.name, right.name));
  const localLayout = entries.find((entry) => entry.name === 'layout.tsx' && entry.isFile());
  const layouts = localLayout
    ? [...inheritedLayouts, sourcePath(projectRoot, path.join(directory, localLayout.name))]
    : inheritedLayouts;

  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const source = sourcePath(projectRoot, absolute);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed in app source: ${source}`);
    if (entry.isDirectory()) {
      parseRouteSegments([...rawSegments, entry.name], source);
      await visit({ projectRoot, directory: absolute, rawSegments: [...rawSegments, entry.name], inheritedLayouts: layouts, definitions, specialFiles });
      continue;
    }
    if (!entry.isFile()) throw new Error(`Unsupported entry in app source: ${source}`);
    if (entry.name === 'not-found.tsx') {
      if (rawSegments.length !== 0) {
        throw new Error(`${source}: not-found.tsx is supported only at the app root.`);
      }
      specialFiles.notFoundSource = source;
      continue;
    }
    if (entry.name === 'page.tsx') {
      const segments = parseRouteSegments(rawSegments, source);
      definitions.push({ source, rawSegments: [...rawSegments], segments, layouts: [...layouts] });
      continue;
    }
    if (entry.name === 'layout.tsx' || entry.name === 'site.css'
      || referencedAssetExtensions.has(path.extname(entry.name).toLowerCase())) continue;
    throw new Error(`Unsupported file in app tree: ${source}`);
  }
}

/**
 * Discover route declarations from disk, then build their pure route graph separately.
 * Pattern ambiguity is rejected before any page's static parameter generator runs.
 */
export async function discoverRouteManifest(vite, appDirectory, projectRoot) {
  const { root, app } = await assertSafeAppDirectory(projectRoot, appDirectory);
  const definitions = [];
  const specialFiles = {};
  await visit({
    projectRoot: root,
    directory: app,
    rawSegments: [],
    inheritedLayouts: [],
    definitions,
    specialFiles,
  });
  if (!definitions.some(({ segments }) => segments.length === 0)) {
    throw new Error('The app tree must contain src/app/page.tsx.');
  }

  const rootLayoutSource = sourcePath(root, path.join(app, 'layout.tsx'));
  if (!definitions.every((route) => route.layouts[0] === rootLayoutSource)) {
    throw new Error(`Every route must inherit the app root layout ${rootLayoutSource}.`);
  }
  if (!specialFiles.notFoundSource) {
    throw new Error('The app tree must contain src/app/not-found.tsx for static 404 output.');
  }

  // Validate the complete route shape before evaluating any page module. Import-time
  // effects and static-param generators must not run for an ambiguous route tree.
  const ordered = orderRouteDefinitions(definitions);
  const loadedRoutes = [];
  for (const route of ordered) {
    const pageModule = await vite.ssrLoadModule(`/${route.source}`);
    if (!isComponentType(pageModule.default)) {
      throw new Error(`${route.source}: page.tsx must have a default component export.`);
    }
    const hasGenerator = Object.hasOwn(pageModule, 'generateStaticParams');
    if (hasGenerator && typeof pageModule.generateStaticParams !== 'function') {
      throw new Error(`${route.source}: generateStaticParams must be a function when exported.`);
    }
    const dynamic = route.segments.some((segment) => segment.kind !== 'static');
    if (dynamic && !hasGenerator) {
      throw new Error(`${route.source} has dynamic segments and must export generateStaticParams() for static output.`);
    }
    if (!dynamic && hasGenerator) {
      throw new Error(`${route.source} exports generateStaticParams() but has no dynamic route segments.`);
    }
    loadedRoutes.push({ ...route, pageModule, hasGenerator });
  }

  const notFoundModule = await vite.ssrLoadModule(`/${specialFiles.notFoundSource}`);
  if (!isComponentType(notFoundModule.default)) {
    throw new Error(`${specialFiles.notFoundSource}: not-found.tsx must have a default component export.`);
  }
  if (Object.hasOwn(notFoundModule, 'generateStaticParams')) {
    throw new Error(`${specialFiles.notFoundSource}: not-found.tsx cannot export generateStaticParams.`);
  }

  // Only after every route and special module has a valid shape may generators run.
  const generated = [];
  for (const route of loadedRoutes) {
    let staticParams = [{}];
    if (route.hasGenerator) {
      try {
        staticParams = await route.pageModule.generateStaticParams();
      } catch (cause) {
        throw new Error(`${route.source}: generateStaticParams() failed.`, { cause });
      }
    }
    generated.push({ ...route, staticParams });
  }

  const manifest = createRouteManifest(generated);
  manifest.notFound = {
    source: specialFiles.notFoundSource,
    module: notFoundModule,
    layouts: [rootLayoutSource],
  };
  return manifest;
}
