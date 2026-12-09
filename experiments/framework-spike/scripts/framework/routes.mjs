import { readdir } from 'node:fs/promises';
import path from 'node:path';

const routeSegment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const parameterSegment = /^\[([a-z][a-z0-9]*)\]$/;

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function discoverPages(appDirectory, projectRoot, directory = appDirectory, segments = []) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => compare(left.name, right.name));
  const pages = [];

  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed in app source: ${absolute}`);
    if (entry.isDirectory()) {
      if (!routeSegment.test(entry.name) && !parameterSegment.test(entry.name)) {
        throw new Error(`Unsupported route directory "${entry.name}"; use a lower-case segment or [param].`);
      }
      pages.push(...await discoverPages(appDirectory, projectRoot, absolute, [...segments, entry.name]));
      continue;
    }
    if (!entry.isFile()) throw new Error(`Unsupported entry in app source: ${absolute}`);
    if (entry.name === 'page.tsx') {
      pages.push({ segments, source: path.relative(projectRoot, absolute).split(path.sep).join('/') });
    } else if (!['layout.tsx', 'site.css'].includes(entry.name)) {
      throw new Error(`Unsupported file in app tree: ${path.relative(projectRoot, absolute)}`);
    }
  }
  return pages;
}

function safeParameter(name, value) {
  if (typeof value !== 'string' || !routeSegment.test(value)) {
    throw new Error(`Generated parameter "${name}" must be a lower-case URL segment; received ${JSON.stringify(value)}.`);
  }
  return value;
}

export function outputFor(outputDirectory, segments) {
  const target = path.resolve(outputDirectory, ...segments, 'index.html');
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe output path generated for route: ${target}`);
  }
  return target;
}

export async function expandRoutes(vite, appDirectory, projectRoot) {
  const pages = await discoverPages(appDirectory, projectRoot);
  if (!pages.some(({ segments }) => segments.length === 0)) {
    throw new Error('The app tree must contain src/app/page.tsx.');
  }
  const expanded = [];

  for (const page of pages) {
    const pageModule = await vite.ssrLoadModule(`/${page.source}`);
    const dynamicNames = page.segments.flatMap((segment) => {
      const match = segment.match(parameterSegment);
      return match?.[1] ? [match[1]] : [];
    });
    let parameterSets = [{}];
    if (dynamicNames.length > 0) {
      if (typeof pageModule.generateStaticParams !== 'function') {
        throw new Error(`${page.source} has dynamic segments and must export generateStaticParams() for static output.`);
      }
      parameterSets = await pageModule.generateStaticParams();
      if (!Array.isArray(parameterSets) || parameterSets.length === 0) {
        throw new Error(`${page.source} generateStaticParams() must return a non-empty array.`);
      }
    } else if (typeof pageModule.generateStaticParams === 'function') {
      throw new Error(`${page.source} exports generateStaticParams() but has no dynamic route segments.`);
    }

    for (const params of parameterSets) {
      if (typeof params !== 'object' || params === null || Array.isArray(params)) {
        throw new Error(`${page.source} generated a non-object route parameter set.`);
      }
      const keys = Object.keys(params).sort(compare);
      if (keys.length !== dynamicNames.length || dynamicNames.some((name) => !keys.includes(name))) {
        throw new Error(`${page.source} must generate exactly these parameter keys: ${dynamicNames.join(', ')}.`);
      }
      const concreteSegments = page.segments.map((segment) => {
        const match = segment.match(parameterSegment);
        return match?.[1] ? safeParameter(match[1], params[match[1]]) : segment;
      });
      expanded.push({ page, pageModule, params, segments: concreteSegments });
    }
  }

  const paths = new Set();
  for (const route of expanded) {
    const key = route.segments.join('/');
    if (paths.has(key)) throw new Error(`Two route sources generate the same URL: /${key}/`);
    paths.add(key);
  }
  expanded.sort((left, right) => compare(left.segments.join('/'), right.segments.join('/')));
  return expanded;
}
