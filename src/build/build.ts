import { copyFile, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { UserError } from '../errors.ts';
import { renderNotFound, renderSourcePage } from '../html/render.ts';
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

async function copyPublicAssets(projectRoot: string, outputDirectory: string, manifest: SiteManifest): Promise<void> {
  for (const asset of manifest.assets) {
    const source = path.join(projectRoot, 'public', asset.source);
    const target = assertSafeRelativeOutput(outputDirectory, asset.output);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(source, target);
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

  for (const route of manifest.routes) add(route.output);
  add('404.html');
  for (const asset of manifest.assets) add(asset.output);
}

async function replaceOutput(staging: string, outputDirectory: string, projectRoot: string): Promise<void> {
  const backup = path.join(projectRoot, `.vjsrouter-backup-${randomUUID()}`);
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
  const outputDirectory = path.join(projectRoot, 'dist');
  const manifest = await discoverSite(projectRoot);
  assertNoOutputCollisions(manifest);

  const staging = await mkdtemp(path.join(projectRoot, '.vjsrouter-build-'));

  try {
    for (const route of manifest.routes) {
      const html = await renderSourcePage(projectRoot, manifest, route.source);
      await writeOutput(staging, route.output, html);
    }
    await writeOutput(staging, '404.html', await renderNotFound(projectRoot, manifest));
    await copyPublicAssets(projectRoot, staging, manifest);
    await replaceOutput(staging, outputDirectory, projectRoot);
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
  for (const route of manifest.routes) await renderSourcePage(projectRoot, manifest, route.source);
  await renderNotFound(projectRoot, manifest);
  return manifest;
}
