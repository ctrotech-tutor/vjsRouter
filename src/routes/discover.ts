import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.ts';
import { loadProjectConfig } from '../config.ts';
import { prefixBasePath } from './paths.ts';
import type { AssetEntry, RouteEntry, SiteManifest } from '../types.ts';

const routeSegment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;

function sourcePath(segments: readonly string[], filename: string): string {
  return path.posix.join(...segments, filename);
}

function projectReadFailure(directory: string, role: 'pages-directory' | 'public-directory', error: unknown): UserError {
  const detail = error instanceof Error ? error.message : String(error);
  return new UserError(`Could not read ${role} ${directory}: ${detail}.`, {
    cause: error,
    code: 'PROJECT_READ_FAILED',
    context: { path: directory, role },
  });
}

function validateSegment(segment: string, parent: readonly string[]): void {
  if (!routeSegment.test(segment)) {
    const location = [...parent, segment].join('/');
    throw new UserError(
      `Invalid route directory "${location}/". Use lower-case ASCII letters and digits separated by single hyphens.`,
      { code: 'INVALID_PROJECT_TREE', context: { path: `${location}/`, role: 'route-directory' } },
    );
  }
}

async function scanPages(pagesDirectory: string, basePath: string): Promise<Pick<SiteManifest, 'routes' | 'layout' | 'notFound'>> {
  const routes: RouteEntry[] = [];
  let layout: string | null = null;
  let notFound: string | null = null;

  async function visit(directory: string, segments: readonly string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (segments.length === 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new UserError(`Pages directory not found: ${pagesDirectory}. Create ${path.join(pagesDirectory, 'index.html')} to get started.`, {
          code: 'INVALID_PROJECT_TREE', context: { path: pagesDirectory, role: 'pages-directory' },
        });
      }
      throw projectReadFailure(directory, 'pages-directory', error);
    }
    entries.sort((left, right) => compare(left.name, right.name));

    for (const entry of entries) {
      const relativePath = sourcePath(segments, entry.name);
      const absolutePath = path.join(directory, entry.name);

      if (entry.isSymbolicLink()) {
        throw new UserError(`Symbolic links are not allowed in the pages directory: ${relativePath}.`, {
          code: 'INVALID_PROJECT_TREE', context: { path: relativePath, role: 'page-entry', reason: 'symlink' },
        });
      }

      if (entry.isDirectory()) {
        validateSegment(entry.name, segments);
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }

      if (!entry.isFile()) {
        throw new UserError(`Unsupported filesystem entry in pages directory: ${relativePath}.`, {
          code: 'INVALID_PROJECT_TREE', context: { path: relativePath, role: 'page-entry', reason: 'unsupported-entry' },
        });
      }

      if (entry.name === 'index.html') {
        const pathname = segments.length === 0 ? '/' : `/${segments.join('/')}/`;
        routes.push({ pathname: prefixBasePath(basePath, pathname), source: relativePath, output: sourcePath(segments, 'index.html') });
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
        { code: 'INVALID_PROJECT_TREE', context: { path: relativePath, role: 'page-entry', reason: 'unsupported-file' } },
      );
    }
  }

  await visit(pagesDirectory, []);
  if (!routes.some((route) => route.output === 'index.html')) {
    throw new UserError(`Missing root page: ${path.join(pagesDirectory, 'index.html')}.`, {
      code: 'INVALID_PROJECT_TREE', context: { path: 'index.html', role: 'root-page', pagesDirectory },
    });
  }

  routes.sort((left, right) => compare(left.pathname, right.pathname));
  return { routes, layout, notFound };
}

async function scanPublic(publicDirectory: string, basePath: string): Promise<AssetEntry[]> {
  const assets: AssetEntry[] = [];

  async function visit(directory: string, segments: readonly string[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (segments.length === 0 && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw projectReadFailure(directory, 'public-directory', error);
    }
    entries.sort((left, right) => compare(left.name, right.name));

    for (const entry of entries) {
      const relativePath = sourcePath(segments, entry.name);
      const absolutePath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        throw new UserError(`Symbolic links are not allowed in public/: ${relativePath}.`, {
          code: 'INVALID_PROJECT_TREE', context: { path: relativePath, role: 'public-entry', reason: 'symlink' },
        });
      }
      if (entry.isDirectory()) {
        await visit(absolutePath, [...segments, entry.name]);
        continue;
      }
      if (!entry.isFile()) {
        throw new UserError(`Unsupported filesystem entry in public/: ${relativePath}.`, {
          code: 'INVALID_PROJECT_TREE', context: { path: relativePath, role: 'public-entry', reason: 'unsupported-entry' },
        });
      }

      const urlPath = prefixBasePath(basePath, `/${[...segments, entry.name].map(encodeURIComponent).join('/')}`);
      assets.push({ urlPath, source: relativePath, output: relativePath });
    }
  }

  await visit(publicDirectory, []);
  assets.sort((left, right) => compare(left.urlPath, right.urlPath));
  return assets;
}

export async function discoverSite(projectRoot: string): Promise<SiteManifest> {
  const config = await loadProjectConfig(projectRoot);
  const [pages, assets] = await Promise.all([
    scanPages(config.pagesPath, config.basePath),
    scanPublic(config.publicPath, config.basePath),
  ]);
  return {
    pagesDirectory: config.pagesPath,
    publicDirectory: config.publicPath,
    outputDirectory: config.outputPath,
    basePath: config.basePath,
    ...pages,
    assets,
  };
}
