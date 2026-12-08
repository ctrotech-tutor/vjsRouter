import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.ts';
import type { SiteManifest } from '../types.ts';
import { composeLayout, validateHtmlPage } from './compose.ts';

export type PageSourceReader = (source: string) => Promise<string>;

export async function renderSourcePage(
  manifest: SiteManifest,
  source: string,
  readPageSource?: PageSourceReader,
): Promise<string> {
  const pagesDirectory = manifest.pagesDirectory;
  const readSource = readPageSource ?? ((relativePath: string) => readFile(path.join(pagesDirectory, relativePath), 'utf8'));
  let pageSource: string;
  try {
    pageSource = await readSource(source);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(`Could not read page ${source}.`, {
      cause: error,
      code: 'PROJECT_READ_FAILED',
      context: { source, role: 'page' },
    });
  }

  if (!manifest.layout) {
    try {
      validateHtmlPage(pageSource, `Page ${source}`);
    } catch (error) {
      throw new UserError(`Invalid page ${source}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
        code: 'INVALID_HTML',
        context: { source, role: 'page' },
      });
    }
    return pageSource;
  }

  let layoutSource: string;
  try {
    layoutSource = await readSource(manifest.layout);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(`Could not read layout ${manifest.layout}.`, {
      cause: error,
      code: 'PROJECT_READ_FAILED',
      context: { source: manifest.layout, role: 'layout' },
    });
  }

  try {
    return composeLayout(layoutSource, pageSource);
  } catch (error) {
    throw new UserError(`Could not compose ${source} with ${manifest.layout}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
      code: 'LAYOUT_COMPOSITION',
      context: { pageSource: source, layoutSource: manifest.layout },
    });
  }
}

export async function renderNotFound(
  manifest: SiteManifest,
  readPageSource?: PageSourceReader,
): Promise<string> {
  if (manifest.notFound) return renderSourcePage(manifest, manifest.notFound, readPageSource);

  const fallback = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page not found</title></head><body><main><h1>Page not found</h1></main></body></html>';
  if (!manifest.layout) return fallback;

  const readSource = readPageSource ?? ((relativePath: string) => readFile(path.join(manifest.pagesDirectory, relativePath), 'utf8'));
  let layoutSource: string;
  try {
    layoutSource = await readSource(manifest.layout);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError(`Could not read layout ${manifest.layout} while rendering the built-in not-found page: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
      code: 'PROJECT_READ_FAILED',
      context: { source: manifest.layout, role: 'layout', during: 'not-found-render' },
    });
  }

  try {
    return composeLayout(layoutSource, fallback);
  } catch (error) {
    throw new UserError(`Could not compose the built-in not-found page with ${manifest.layout}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
      code: 'LAYOUT_COMPOSITION',
      context: { pageSource: '<built-in 404>', layoutSource: manifest.layout },
    });
  }
}
