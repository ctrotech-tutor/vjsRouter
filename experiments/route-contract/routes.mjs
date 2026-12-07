import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const segmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const internalOrigin = 'http://vjs-router.invalid';

function sourcePath(segments, filename) {
  return path.posix.join(...segments, filename);
}

function validateSegment(segment, relativeDirectory) {
  if (!segmentPattern.test(segment)) {
    const location = relativeDirectory ? `${relativeDirectory}/` : '';
    throw new Error(
      `Invalid route directory "${location}${segment}/". Use lower-case ASCII letters and digits separated by single hyphens.`,
    );
  }
}

export async function discoverRoutes(pagesDirectory) {
  const root = path.resolve(pagesDirectory);
  const routes = [];
  let layout = null;
  let notFound = null;

  async function visit(directory, segments) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));

    for (const entry of entries) {
      const relativeDirectory = segments.join('/');
      const relativePath = sourcePath(segments, entry.name);
      const absolutePath = path.join(directory, entry.name);

      if (entry.isSymbolicLink()) {
        throw new Error(`Symbolic links are not allowed in the pages directory: ${relativePath}.`);
      }

      if (entry.isDirectory()) {
        validateSegment(entry.name, relativeDirectory);
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }

      if (!entry.isFile()) {
        throw new Error(`Unsupported filesystem entry in pages directory: ${relativePath}.`);
      }

      if (entry.name === 'index.html') {
        const pathname = segments.length === 0 ? '/' : `/${segments.join('/')}/`;
        const output = sourcePath(segments, 'index.html');
        routes.push({ pathname, source: relativePath, output });
        continue;
      }

      if (segments.length === 0 && entry.name === '_layout.html') {
        layout = relativePath;
        continue;
      }

      if (segments.length === 0 && entry.name === '404.html') {
        notFound = relativePath;
        continue;
      }

      throw new Error(
        `Unsupported file in pages directory: ${relativePath}. Pages must be named index.html; place static assets in public/.`,
      );
    }
  }

  await visit(root, []);
  if (!routes.some((route) => route.pathname === '/')) {
    throw new Error(`Missing root page: ${path.join(root, 'index.html')}.`);
  }

  routes.sort((a, b) => a.pathname < b.pathname ? -1 : a.pathname > b.pathname ? 1 : 0);
  return { routes, layout, notFound };
}

export function normalizeRequestPath(requestTarget) {
  if (typeof requestTarget !== 'string' || !requestTarget.startsWith('/') || requestTarget.startsWith('//')) {
    throw new Error('Expected an origin-form request target beginning with a single slash.');
  }

  const url = new URL(requestTarget, internalOrigin);
  if (url.origin !== internalOrigin) throw new Error('Cross-origin request targets are not valid routes.');

  const rawPath = requestTarget.split(/[?#]/, 1)[0];
  const rawSegments = rawPath.slice(1).split('/');
  const segments = [];

  for (const rawSegment of rawSegments) {
    if (rawSegment === '') continue;

    let segment;
    try {
      segment = decodeURIComponent(rawSegment);
    } catch {
      throw new Error(`Malformed percent escape in route path segment "${rawSegment}".`);
    }

    if (segment === '.' || segment === '..' || /[\/\\\u0000-\u001f\u007f]/.test(segment)) {
      throw new Error(`Unsafe route path segment "${rawSegment}".`);
    }
    segments.push(segment);
  }

  if (segments.at(-1) === 'index.html') segments.pop();

  const pathname = segments.length === 0
    ? '/'
    : `/${segments.map(encodeURIComponent).join('/')}/`;

  return {
    pathname,
    search: url.search,
    hash: url.hash,
    needsRedirect: rawPath !== pathname,
  };
}

export function resolveRoute(manifest, requestTarget) {
  const normalized = normalizeRequestPath(requestTarget);
  const route = manifest.routes.find((candidate) => candidate.pathname === normalized.pathname);

  if (!route) return { kind: 'not-found', pathname: normalized.pathname };
  if (normalized.needsRedirect) {
    return {
      kind: 'redirect',
      statusCode: 308,
      location: `${normalized.pathname}${normalized.search}`,
      route,
    };
  }
  return { kind: 'page', route };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  console.error('This module is an experiment; import discoverRoutes() or normalizeRequestPath() from tests.');
  process.exitCode = 2;
}
