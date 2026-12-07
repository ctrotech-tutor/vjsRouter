import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.ts';
import type { AssetEntry, RouteEntry, SiteManifest } from '../types.ts';

const routeSegment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

function sourcePath(segments: readonly string[], filename: string): string {
  return path.posix.join(...segments, filename);
}

function validateSegment(segment: string, parent: readonly string[]): void {
  if (!routeSegment.test(segment)) {
    const location = [...parent, segment].join('/');
    throw new UserError(
      `Invalid route directory "${location}/". Use lower-case ASCII letters and digits separated by single hyphens.`,
    );
  }
}

async function scanPages(root: string): Promise<Pick<SiteManifest, 'routes' | 'layout' | 'notFound'>> {
  const pagesDirectory = path.join(root, 'src', 'pages');
  const routes: RouteEntry[] = [];
  let layout: string | null = null;
  let notFound: string | null = null;

  async function visit(directory: string, segments: readonly string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (segments.length === 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new UserError(`Pages directory not found: ${pagesDirectory}. Create src/pages/index.html to get started.`);
      }
      throw error;
    }
    entries.sort((left, right) => compare(left.name, right.name));

    for (const entry of entries) {
      const relativePath = sourcePath(segments, entry.name);
      const absolutePath = path.join(directory, entry.name);

      if (entry.isSymbolicLink()) {
        throw new UserError(`Symbolic links are not allowed in the pages directory: ${relativePath}.`);
      }

      if (entry.isDirectory()) {
        validateSegment(entry.name, segments);
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }

      if (!entry.isFile()) {
        throw new UserError(`Unsupported filesystem entry in pages directory: ${relativePath}.`);
      }

      if (entry.name === 'index.html') {
        const pathname = segments.length === 0 ? '/' : `/${segments.join('/')}/`;
        routes.push({ pathname, source: relativePath, output: sourcePath(segments, 'index.html') });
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

      throw new UserError(
        `Unsupported file in pages directory: ${relativePath}. Pages must be named index.html; put static assets in public/.`,
      );
    }
  }

  await visit(pagesDirectory, []);
  if (!routes.some((route) => route.pathname === '/')) {
    throw new UserError(`Missing root page: ${path.join(pagesDirectory, 'index.html')}.`);
  }

  routes.sort((left, right) => compare(left.pathname, right.pathname));
  return { routes, layout, notFound };
}

async function scanPublic(root: string): Promise<AssetEntry[]> {
  const publicDirectory = path.join(root, 'public');
  const assets: AssetEntry[] = [];

  async function visit(directory: string, segments: readonly string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (segments.length === 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    entries.sort((left, right) => compare(left.name, right.name));

    for (const entry of entries) {
      const relativePath = sourcePath(segments, entry.name);
      const absolutePath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new UserError(`Symbolic links are not allowed in public/: ${relativePath}.`);
      }
      if (entry.isDirectory()) {
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }
      if (!entry.isFile()) {
        throw new UserError(`Unsupported filesystem entry in public/: ${relativePath}.`);
      }

      const urlPath = `/${[...segments, entry.name].map(encodeURIComponent).join('/')}`;
      assets.push({ urlPath, source: relativePath, output: relativePath });
    }
  }

  await visit(publicDirectory, []);
  assets.sort((left, right) => compare(left.urlPath, right.urlPath));
  return assets;
}

export async function discoverSite(projectRoot: string): Promise<SiteManifest> {
  const root = path.resolve(projectRoot);
  const [pages, assets] = await Promise.all([scanPages(root), scanPublic(root)]);
  return { ...pages, assets };
}
