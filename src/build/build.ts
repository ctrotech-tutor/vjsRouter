import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { UserError } from '../errors.ts';
import { renderNotFound, renderSourcePage } from '../html/render.ts';
import { rewriteCssUrls, rewriteHtmlUrls } from '../html/urls.ts';
import { prefixBasePath } from '../routes/paths.ts';
import { discoverSite } from '../routes/discover.ts';
import type { SiteManifest } from '../types.ts';

interface BuildResult {
  readonly manifest: SiteManifest;
  readonly outputDirectory: string;
}

async function exists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function assertSafeRelativeOutput(outputDirectory: string, relativePath: string): string {
  const target = path.resolve(outputDirectory, relativePath);
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new UserError(`Unsafe build output path: ${relativePath}.`);
  }
  return target;
}

async function writeOutput(outputDirectory: string, relativePath: string, contents: string | Buffer): Promise<void> {
  const target = assertSafeRelativeOutput(outputDirectory, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}

async function copyPublicAssets(outputDirectory: string, manifest: SiteManifest): Promise<void> {
  for (const asset of manifest.assets) {
    const source = path.join(manifest.publicDirectory, asset.source);
    const target = assertSafeRelativeOutput(outputDirectory, asset.output);
    await mkdir(path.dirname(target), { recursive: true });
    if (manifest.basePath !== '/' && path.extname(asset.source).toLowerCase() === '.css') {
      const css = await readFile(source, 'utf8');
      await writeFile(target, rewriteCssUrls(css, manifest.basePath));
    } else {
      await copyFile(source, target);
    }
  }
}

function assertNoOutputCollisions(manifest: SiteManifest): void {
  const outputs = new Map<string, string>();
  const add = (output: string): void => {
    const key = output.toLowerCase();
    const existing = outputs.get(key);
    if (existing) {
      throw new UserError(`Build outputs ${existing} and ${output} collide on case-insensitive filesystems.`);
    }

    const segments = output.split('/');
    for (let index = 1; index < segments.length; index++) {
      const parent = segments.slice(0, index).join('/').toLowerCase();
      const parentFile = outputs.get(parent);
      if (parentFile) throw new UserError(`Build output ${output} conflicts with file ${parentFile}.`);
    }
    for (const [otherKey, otherPath] of outputs) {
      if (otherKey.startsWith(`${key}/`)) {
        throw new UserError(`Build output ${output} conflicts with file ${otherPath}.`);
      }
    }
    outputs.set(key, output);
  };

  add(prefixBasePath(manifest.basePath, '/__vjsrouter').slice(1));
  for (const route of manifest.routes) add(route.output);
  add('404.html');
  for (const asset of manifest.assets) add(asset.output);
}

async function replaceOutput(staging: string, outputDirectory: string): Promise<void> {
  const backup = path.join(path.dirname(outputDirectory), `.vjsrouter-backup-${randomUUID()}`);
  const outputExists = await exists(outputDirectory);

  if (outputExists) {
    const info = await lstat(outputDirectory);
    if (info.isSymbolicLink()) throw new UserError(`Refusing to replace a symlink at ${outputDirectory}.`);
    await rename(outputDirectory, backup);
  }

  try {
    await rename(staging, outputDirectory);
  } catch (error) {
    if (outputExists) await rename(backup, outputDirectory);
    throw error;
  }

  if (outputExists) await rm(backup, { recursive: true, force: true });
}

export async function buildSite(projectDirectory: string): Promise<BuildResult> {
  const projectRoot = path.resolve(projectDirectory);
  const manifest = await discoverSite(projectRoot);
  const outputDirectory = manifest.outputDirectory;
  assertNoOutputCollisions(manifest);

  await mkdir(path.dirname(outputDirectory), { recursive: true });
  const staging = await mkdtemp(path.join(path.dirname(outputDirectory), '.vjsrouter-build-'));

  try {
    for (const route of manifest.routes) {
      const html = await renderSourcePage(manifest, route.source);
      await writeOutput(staging, route.output, rewriteHtmlUrls(html, manifest.basePath));
    }
    const notFound = await renderNotFound(manifest);
    await writeOutput(staging, '404.html', rewriteHtmlUrls(notFound, manifest.basePath));
    await copyPublicAssets(staging, manifest);
    await replaceOutput(staging, outputDirectory);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }

  return { manifest, outputDirectory };
}

export async function checkSite(projectDirectory: string): Promise<SiteManifest> {
  const projectRoot = path.resolve(projectDirectory);
  const manifest = await discoverSite(projectRoot);
  assertNoOutputCollisions(manifest);
  for (const route of manifest.routes) {
    rewriteHtmlUrls(await renderSourcePage(manifest, route.source), manifest.basePath);
  }
  rewriteHtmlUrls(await renderNotFound(manifest), manifest.basePath);
  if (manifest.basePath !== '/') {
    for (const asset of manifest.assets) {
      if (path.extname(asset.source).toLowerCase() !== '.css') continue;
      const css = await readFile(path.join(manifest.publicDirectory, asset.source), 'utf8');
      rewriteCssUrls(css, manifest.basePath);
    }
  }
  return manifest;
}
