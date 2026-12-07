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

async function acquireBuildLock(outputDirectory: string): Promise<string> {
  const lockDirectory = path.join(
    path.dirname(outputDirectory),
    `.vjsrouter-build-lock-${path.basename(outputDirectory)}`,
  );
  try {
    await mkdir(lockDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new UserError(
        `A build for ${outputDirectory} is already running or left an interrupted lock at ${lockDirectory}. ` +
        `If no build is active, remove that lock directory and retry.`,
        { cause: error },
      );
    }
    throw error;
  }

  try {
    await writeFile(
      path.join(lockDirectory, 'owner.json'),
      `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`,
      { flag: 'wx' },
    );
  } catch (error) {
    try {
      await rm(lockDirectory, { recursive: true, force: true });
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `Could not write lock metadata or clean up the incomplete build lock at ${lockDirectory}.`,
      );
    }
    throw error;
  }
  return lockDirectory;
}

async function replaceOutput(staging: string, outputDirectory: string): Promise<void> {
  const backup = path.join(path.dirname(outputDirectory), `.vjsrouter-backup-${randomUUID()}`);
  const outputExists = await exists(outputDirectory);
  let backupCreated = false;

  if (outputExists) {
    const info = await lstat(outputDirectory);
    if (info.isSymbolicLink()) throw new UserError(`Refusing to replace a symlink at ${outputDirectory}.`);
    if (!info.isDirectory()) throw new UserError(`Refusing to replace a non-directory at ${outputDirectory}.`);
    await rename(outputDirectory, backup);
    backupCreated = true;
  }

  try {
    await rename(staging, outputDirectory);
  } catch (promotionError) {
    if (backupCreated) {
      try {
        await rename(backup, outputDirectory);
      } catch (rollbackError) {
        throw new AggregateError(
          [promotionError, rollbackError],
          `Could not promote the new build or restore the previous output. The previous output remains at ${backup}.`,
        );
      }
    }
    throw promotionError;
  }

  if (backupCreated) {
    try {
      await rm(backup, { recursive: true, force: true });
    } catch (error) {
      throw new UserError(
        `The new build is active at ${outputDirectory}, but the previous-output backup could not be removed: ${backup}.`,
        { cause: error },
      );
    }
  }
}

export async function buildSite(projectDirectory: string): Promise<BuildResult> {
  const projectRoot = path.resolve(projectDirectory);
  const manifest = await discoverSite(projectRoot);
  const outputDirectory = manifest.outputDirectory;
  assertNoOutputCollisions(manifest);

  const outputParent = path.dirname(outputDirectory);
  await mkdir(outputParent, { recursive: true });
  const lockDirectory = await acquireBuildLock(outputDirectory);
  let staging: string | undefined;
  let buildFailed = false;
  let buildError: unknown;

  try {
    try {
      staging = await mkdtemp(path.join(outputParent, '.vjsrouter-build-'));
      for (const route of manifest.routes) {
        const html = await renderSourcePage(manifest, route.source);
        await writeOutput(staging, route.output, rewriteHtmlUrls(html, manifest.basePath));
      }
      const notFound = await renderNotFound(manifest);
      await writeOutput(staging, '404.html', rewriteHtmlUrls(notFound, manifest.basePath));
      await copyPublicAssets(staging, manifest);
      await replaceOutput(staging, outputDirectory);
    } catch (error) {
      buildFailed = true;
      buildError = error;
    }

    if (staging) {
      try {
        await rm(staging, { recursive: true, force: true });
      } catch (error) {
        buildError = buildFailed
          ? new AggregateError([buildError, error], `Build failed and its staging directory could not be removed: ${staging}.`)
          : new UserError(`The build completed, but its staging directory could not be removed: ${staging}.`, { cause: error });
        buildFailed = true;
      }
    }
  } finally {
    try {
      await rm(lockDirectory, { recursive: true, force: true });
    } catch (error) {
      if (buildFailed) {
        buildError = new AggregateError([buildError, error], `Build failed and its build lock could not be removed: ${lockDirectory}.`);
      } else {
        buildError = new UserError(
          `The build output may be complete, but its lock could not be removed: ${lockDirectory}.`,
          { cause: error },
        );
        buildFailed = true;
      }
    }
  }

  if (buildFailed) throw buildError;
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
