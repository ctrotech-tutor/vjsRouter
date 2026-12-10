import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { createRouteManifest, parseRouteSegments, routePattern } from './route-graph.mjs';

const staticSegmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const dynamicSegmentPattern = /^\[\.{0,3}[a-z][a-z0-9]*\]$/;

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sourcePath(projectRoot, absolute) {
  return path.relative(projectRoot, absolute).split(path.sep).join('/');
}

function validateDirectory(segment, source) {
  if (!staticSegmentPattern.test(segment) && !dynamicSegmentPattern.test(segment)) {
    throw new Error(`${source}: unsupported route directory "${segment}".`);
  }
}

async function visit({ vite, appDirectory, projectRoot, directory, rawSegments, layouts, definitions, specialFiles }) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => compare(left.name, right.name));
  const localLayout = entries.find((entry) => entry.name === 'layout.tsx' && entry.isFile());
  const localLayouts = localLayout
    ? [...layouts, sourcePath(projectRoot, path.join(directory, localLayout.name))]
    : layouts;

  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const source = sourcePath(projectRoot, absolute);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed in app source: ${source}`);
    if (entry.isDirectory()) {
      validateDirectory(entry.name, source);
      await visit({ vite, appDirectory, projectRoot, directory: absolute, rawSegments: [...rawSegments, entry.name], layouts: localLayouts, definitions, specialFiles });
      continue;
    }
    if (!entry.isFile()) throw new Error(`Unsupported entry in app tree: ${source}`);
    if (entry.name === 'not-found.tsx') {
      if (rawSegments.length !== 0) {
        throw new Error(`${source}: only the app-level not-found.tsx is supported in this static spike.`);
      }
      if (specialFiles.notFound) throw new Error(`Duplicate app-level not-found module: ${source}`);
      const pageModule = await vite.ssrLoadModule(`/${source}`);
      if (typeof pageModule.default !== 'function') {
        throw new Error(`${source}: not-found.tsx must have a default component export.`);
      }
      specialFiles.notFound = { source, pageModule };
      continue;
    }
    if (entry.name === 'page.tsx') {
      const segments = parseRouteSegments(rawSegments, source);
      const pageModule = await vite.ssrLoadModule(`/${source}`);
      const dynamic = segments.some((segment) => segment.kind !== 'static');
      const hasRenderMode = Object.hasOwn(pageModule, 'renderMode');
      const renderMode = hasRenderMode ? pageModule.renderMode : 'static';
      const hasStaticParamGenerator = Object.hasOwn(pageModule, 'generateStaticParams');
      const hasNotFoundGuard = Object.hasOwn(pageModule, 'isNotFound');
      if (!['static', 'ssr', 'hybrid'].includes(renderMode)) {
        throw new Error(`${source}: renderMode must be "static", "ssr", or "hybrid".`);
      }
      if (hasStaticParamGenerator && typeof pageModule.generateStaticParams !== 'function') {
        throw new Error(`${source}: generateStaticParams must be a function when exported.`);
      }
      if (hasNotFoundGuard && typeof pageModule.isNotFound !== 'function') {
        throw new Error(`${source}: isNotFound must be a function when exported.`);
      }
      if (hasNotFoundGuard && renderMode === 'static') {
        throw new Error(`${source}: isNotFound is only supported for routes with renderMode "ssr" or "hybrid".`);
      }
      if (renderMode !== 'static' && !dynamic) {
        throw new Error(`${source}: renderMode "${renderMode}" requires a dynamic route segment.`);
      }
      let staticParams = [{}];
      if (renderMode === 'ssr') {
        if (hasStaticParamGenerator) {
          throw new Error(`${source}: SSR-only routes cannot export generateStaticParams(); use renderMode "hybrid" to combine static paths with SSR fallback.`);
        }
        staticParams = [];
      } else if (dynamic) {
        if (!hasStaticParamGenerator) {
          throw new Error(`${source} has dynamic segments and must export generateStaticParams() for static or hybrid output, or opt into renderMode "ssr".`);
        }
        staticParams = await pageModule.generateStaticParams();
        if (!Array.isArray(staticParams) || staticParams.length === 0) {
          throw new Error(`${source} generateStaticParams() must return a non-empty array.`);
        }
      } else if (hasStaticParamGenerator) {
        throw new Error(`${source} exports generateStaticParams() but has no dynamic route segments.`);
      }
      definitions.push({
        pattern: routePattern(segments),
        source,
        segments,
        layouts: localLayouts,
        pageModule,
        staticParams,
        renderMode,
      });
      continue;
    }
    if (entry.name === 'layout.tsx' || entry.name.endsWith('.module.css') || (rawSegments.length === 0 && entry.name === 'site.css')) continue;
    throw new Error(`Unsupported file in app tree: ${source}`);
  }
}

export async function discoverRouteManifest(vite, appDirectory, projectRoot) {
  const definitions = [];
  const specialFiles = {};
  await visit({ vite, appDirectory, projectRoot, directory: appDirectory, rawSegments: [], layouts: [], definitions, specialFiles });
  if (!definitions.some((route) => route.segments.length === 0)) {
    throw new Error('The app tree must contain src/app/page.tsx.');
  }
  const rootLayoutSource = sourcePath(projectRoot, path.join(appDirectory, 'layout.tsx'));
  if (!definitions.every((route) => route.layouts[0] === rootLayoutSource)) {
    throw new Error(`Every route must inherit the app root layout ${rootLayoutSource}.`);
  }
  return { ...createRouteManifest(definitions), notFound: specialFiles.notFound ?? null };
}
