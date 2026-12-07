import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from '../errors.ts';
import type { SiteManifest } from '../types.ts';
import { composeLayout, validateHtmlPage } from './compose.ts';

export async function renderSourcePage(
  projectRoot: string,
  manifest: SiteManifest,
  source: string,
): Promise<string> {
  const pagesDirectory = path.join(projectRoot, 'src', 'pages');
  const pagePath = path.join(pagesDirectory, source);
  let pageSource: string;
  try {
    pageSource = await readFile(pagePath, 'utf8');
  } catch (error) {
    throw new UserError(`Could not read page ${source}.`, { cause: error });
  }

  if (!manifest.layout) {
    try {
      validateHtmlPage(pageSource, `Page ${source}`);
    } catch (error) {
      throw new UserError(`Invalid page ${source}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    return pageSource;
  }

  const layoutPath = path.join(pagesDirectory, manifest.layout);
  let layoutSource: string;
  try {
    layoutSource = await readFile(layoutPath, 'utf8');
  } catch (error) {
    throw new UserError(`Could not read layout ${manifest.layout}.`, { cause: error });
  }

  try {
    return composeLayout(layoutSource, pageSource);
  } catch (error) {
    throw new UserError(`Could not compose ${source} with ${manifest.layout}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export async function renderNotFound(projectRoot: string, manifest: SiteManifest): Promise<string> {
  if (manifest.notFound) return renderSourcePage(projectRoot, manifest, manifest.notFound);

  const fallback = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page not found</title></head><body><main><h1>Page not found</h1></main></body></html>';
  if (!manifest.layout) return fallback;

  const layoutPath = path.join(projectRoot, 'src', 'pages', manifest.layout);
  try {
    const layoutSource = await readFile(layoutPath, 'utf8');
    return composeLayout(layoutSource, fallback);
  } catch (error) {
    throw new UserError(`Could not compose the built-in not-found page with ${manifest.layout}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}
