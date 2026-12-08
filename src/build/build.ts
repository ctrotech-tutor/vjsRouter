import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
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

interface BuildLock { readonly directory: string; }
interface FileIdentity {
  readonly device: string;
  readonly inode: string;
  readonly size: string;
  readonly modified: string;
  readonly changed: string;
}
interface FileFingerprint {
  readonly path: string;
  readonly relativePath: string;
  readonly identity: FileIdentity;
  readonly digest: string;
}
interface PromotionRecoveryPlan {
  readonly phase: 'promotion-prepared';
  readonly outputDirectory: string;
  readonly stagingDirectory: string;
  readonly backupDirectory: string;
  readonly previousOutputExists: boolean;
}

function fileIdentity(info: Awaited<ReturnType<typeof lstat>>): FileIdentity {
  return {
    device: String(info.dev), inode: String(info.ino), size: String(info.size),
    modified: String(info.mtimeMs), changed: String(info.ctimeMs),
  };
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
  return left.device === right.device && left.inode === right.inode && left.size === right.size &&
    left.modified === right.modified && left.changed === right.changed;
}

async function exists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new UserError(`Could not inspect existing build output ${target}: ${describeError(error)}.`, {
      cause: error, code: 'BUILD_FAILED', context: { outputDirectory: target, operation: 'inspect-output' },
    });
  }
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as NodeJS.ErrnoException).code;
  return code ? `${message} (${code})` : message;
}

function isMissingPath(error: unknown, expectedPath: string): boolean {
  const errno = error as NodeJS.ErrnoException;
  if (errno.code !== 'ENOENT' && errno.code !== 'ENOTDIR') return false;
  if (typeof errno.path !== 'string') return true;
  return path.resolve(errno.path) === path.resolve(expectedPath);
}

function isErrorForPath(error: unknown, expectedPath: string): boolean {
  const errorPath = (error as NodeJS.ErrnoException).path;
  return typeof errorPath === 'string' && path.resolve(errorPath) === path.resolve(expectedPath);
}

function changedPageInput(relativePath: string, operation: string, cause: unknown): UserError {
  return new UserError(`The build failed; no output was committed because pages/${relativePath} changed while being read.`, {
    cause, code: 'BUILD_INPUT_CHANGED', context: { path: `pages/${relativePath}`, operation },
  });
}

function pageSourceReadFailure(relativePath: string, operation: string, cause: unknown): UserError {
  return new UserError(`Could not read page source pages/${relativePath} during ${operation}: ${describeError(cause)}.`, {
    cause, code: 'PROJECT_READ_FAILED',
    context: { source: `pages/${relativePath}`, role: 'page', operation },
  });
}

function changedPublicInput(relativePath: string, operation: string, cause: unknown): UserError {
  return new UserError(`The public asset public/${relativePath} changed while it was being copied; no output was committed.`, {
    cause, code: 'BUILD_INPUT_CHANGED', context: { path: `public/${relativePath}`, operation },
  });
}

function publicAssetReadFailure(relativePath: string, operation: string, cause: unknown): UserError {
  return new UserError(`Could not read public asset public/${relativePath} during ${operation}: ${describeError(cause)}.`, {
    cause, code: 'PROJECT_READ_FAILED',
    context: { source: `public/${relativePath}`, role: 'public-asset', operation },
  });
}

function stagedWriteFailure(stagingDirectory: string, outputPath: string, operation: string, cause: unknown): UserError {
  return new UserError(`Could not write staged build output ${outputPath}: ${describeError(cause)}.`, {
    cause, code: 'BUILD_FAILED', context: { stagingDirectory, outputPath, operation },
  });
}

function assertSafeRelativeOutput(outputDirectory: string, relativePath: string): string {
  const target = path.resolve(outputDirectory, relativePath);
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new UserError(`Unsafe build output path: ${relativePath}.`, {
      code: 'BUILD_OUTPUT_CONFLICT', context: { outputDirectory, outputPath: relativePath },
    });
  }
  return target;
}

async function writeOutput(outputDirectory: string, relativePath: string, contents: string | Buffer): Promise<void> {
  const target = assertSafeRelativeOutput(outputDirectory, relativePath);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw stagedWriteFailure(outputDirectory, relativePath, 'write-staging', error);
  }
}

async function copyPublicAssets(
  outputDirectory: string,
  manifest: SiteManifest,
  fingerprints: FileFingerprint[],
): Promise<void> {
  for (const asset of manifest.assets) {
    const source = path.join(manifest.publicDirectory, asset.source);
    const target = assertSafeRelativeOutput(outputDirectory, asset.output);
    try {
      await mkdir(path.dirname(target), { recursive: true });
    } catch (error) {
      throw stagedWriteFailure(outputDirectory, asset.output, 'prepare-public-output', error);
    }
    let before: Awaited<ReturnType<typeof lstat>>;
    try {
      before = await lstat(source);
    } catch (error) {
      if (isMissingPath(error, source)) throw changedPublicInput(asset.source, 'read-for-copy', error);
      throw publicAssetReadFailure(asset.source, 'read-for-copy', error);
    }
    if (before.isSymbolicLink() || !before.isFile()) {
      throw new UserError(`The public asset public/${asset.source} is no longer a regular file; no output was committed.`, {
        code: 'BUILD_INPUT_CHANGED', context: { path: `public/${asset.source}`, operation: 'read-for-copy' },
      });
    }
    const identity = fileIdentity(before);
    const hash = createHash('sha256');
    if (manifest.basePath !== '/' && path.extname(asset.source).toLowerCase() === '.css') {
      let contents: Buffer;
      try {
        contents = await readFile(source);
      } catch (error) {
        if (isMissingPath(error, source)) throw changedPublicInput(asset.source, 'copy', error);
        throw publicAssetReadFailure(asset.source, 'copy', error);
      }
      hash.update(contents);
      try {
        await writeFile(target, rewriteCssUrls(contents.toString('utf8'), manifest.basePath), { flag: 'wx' });
      } catch (error) {
        throw stagedWriteFailure(outputDirectory, asset.output, 'copy-public-asset', error);
      }
    } else {
      const hashingTransform = new Transform({
        transform(chunk: Buffer, _encoding, callback) { hash.update(chunk); callback(null, chunk); },
      });
      try {
        await pipeline(createReadStream(source), hashingTransform, createWriteStream(target, { flags: 'wx' }));
      } catch (error) {
        if (isMissingPath(error, source)) throw changedPublicInput(asset.source, 'copy', error);
        if (isErrorForPath(error, target)) throw stagedWriteFailure(outputDirectory, asset.output, 'copy-public-asset', error);
        if (isErrorForPath(error, source)) throw publicAssetReadFailure(asset.source, 'copy', error);
        throw error;
      }
    }
    let after: Awaited<ReturnType<typeof lstat>>;
    try {
      after = await lstat(source);
    } catch (error) {
      if (isMissingPath(error, source)) throw changedPublicInput(asset.source, 'verify-copy', error);
      throw publicAssetReadFailure(asset.source, 'verify-copy', error);
    }
    if (!sameIdentity(identity, fileIdentity(after))) {
      throw changedPublicInput(asset.source, 'copy', new Error('file identity changed'));
    }
    fingerprints.push({ path: source, relativePath: `public/${asset.source}`, identity, digest: hash.digest('hex') });
  }
}

function createPageSourceReader(
  manifest: SiteManifest,
  fingerprints: Map<string, FileFingerprint>,
): (relativePath: string) => Promise<string> {
  const cache = new Map<string, string>();
  return async (relativePath) => {
    const cached = cache.get(relativePath);
    if (cached !== undefined) return cached;
    const source = path.join(manifest.pagesDirectory, relativePath);
    let before: Awaited<ReturnType<typeof lstat>>;
    try {
      before = await lstat(source);
    } catch (error) {
      if (isMissingPath(error, source)) throw changedPageInput(relativePath, 'read-for-render', error);
      throw pageSourceReadFailure(relativePath, 'stat-for-render', error);
    }
    if (before.isSymbolicLink() || !before.isFile()) {
      throw new UserError(`The build failed; no output was committed because pages/${relativePath} is no longer a regular file.`, {
        code: 'BUILD_INPUT_CHANGED', context: { path: `pages/${relativePath}`, operation: 'read-for-render' },
      });
    }
    const identity = fileIdentity(before);
    let contents: string;
    let after: Awaited<ReturnType<typeof lstat>>;
    try {
      contents = await readFile(source, 'utf8');
      after = await lstat(source);
    } catch (error) {
      if (isMissingPath(error, source)) throw changedPageInput(relativePath, 'read-for-render', error);
      throw pageSourceReadFailure(relativePath, 'read-for-render', error);
    }
    if (!sameIdentity(identity, fileIdentity(after))) {
      throw changedPageInput(relativePath, 'read-for-render', new Error('file identity changed'));
    }
    fingerprints.set(source, {
      path: source, relativePath: `pages/${relativePath}`, identity,
      digest: createHash('sha256').update(contents).digest('hex'),
    });
    cache.set(relativePath, contents);
    return contents;
  };
}

async function digestFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function verifyInputFingerprints(fingerprints: Iterable<FileFingerprint>): Promise<void> {
  for (const fingerprint of fingerprints) {
    let changed = false;
    try {
      const before = await lstat(fingerprint.path);
      const digest = await digestFile(fingerprint.path);
      const after = await lstat(fingerprint.path);
      changed = before.isSymbolicLink() || !before.isFile() ||
        !sameIdentity(fingerprint.identity, fileIdentity(before)) ||
        !sameIdentity(fingerprint.identity, fileIdentity(after)) || digest !== fingerprint.digest;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        if (fingerprint.relativePath.startsWith('public/')) {
          throw publicAssetReadFailure(fingerprint.relativePath.slice('public/'.length), 'verify-copy', error);
        }
        throw pageSourceReadFailure(fingerprint.relativePath.slice('pages/'.length), 'verify-render', error);
      }
      changed = true;
    }

    if (!changed) continue;
    if (fingerprint.relativePath.startsWith('public/')) {
      throw new UserError(`The public asset ${fingerprint.relativePath} changed while it was being copied; no output was committed.`, {
        code: 'BUILD_INPUT_CHANGED', context: { path: fingerprint.relativePath, operation: 'verify-copy' },
      });
    }
    throw new UserError(`The build failed; no output was committed because ${fingerprint.relativePath} changed during the build.`, {
      code: 'BUILD_INPUT_CHANGED', context: { path: fingerprint.relativePath, operation: 'verify-render' },
    });
  }
}

async function configFingerprint(projectRoot: string): Promise<string | null> {
  try {
    return createHash('sha256').update(await readFile(path.join(projectRoot, 'vjsrouter.config.json'))).digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new UserError(`Could not read vjsrouter.config.json: ${describeError(error)}.`, {
      cause: error, code: 'PROJECT_READ_FAILED', context: { source: 'vjsrouter.config.json', role: 'config' },
    });
  }
}

async function verifyStableManifest(projectRoot: string, original: SiteManifest, initialConfig: string | null): Promise<void> {
  let current: SiteManifest;
  let currentConfig: string | null;
  try {
    current = await discoverSite(projectRoot);
    currentConfig = await configFingerprint(projectRoot);
  } catch (error) {
    if (!(error instanceof UserError) || error.code === 'PROJECT_READ_FAILED') throw error;
    throw new UserError(
      'The build could not commit output because the stable project snapshot changed: configuration, routes, or public assets changed during the build.',
      { cause: error, code: 'BUILD_INPUT_CHANGED', context: { operation: 'manifest-validation' } },
    );
  }
  if (JSON.stringify(current) !== JSON.stringify(original) || currentConfig !== initialConfig) {
    throw new UserError(
      'The build could not commit output because the stable project snapshot changed: configuration, routes, or public assets changed during the build.',
      { code: 'BUILD_INPUT_CHANGED', context: { operation: 'manifest-validation' } },
    );
  }
}

function assertNoOutputCollisions(manifest: SiteManifest): void {
  const outputs = new Map<string, string>();
  // Index the earliest output below every parent so conflict checks stay path-depth-bound, not output-count-bound.
  const firstDescendant = new Map<string, string>();
  const add = (output: string): void => {
    const key = output.toLowerCase();
    const existing = outputs.get(key);
    if (existing) {
      throw new UserError(`Build outputs ${existing} and ${output} collide on case-insensitive filesystems.`, {
        code: 'BUILD_OUTPUT_CONFLICT', context: { outputPath: output, conflictWith: existing },
      });
    }
    const segments = output.split('/');
    for (let index = 1; index < segments.length; index++) {
      const parentFile = outputs.get(segments.slice(0, index).join('/').toLowerCase());
      if (parentFile) throw new UserError(`Build output ${output} conflicts with file ${parentFile}.`, {
        code: 'BUILD_OUTPUT_CONFLICT', context: { outputPath: output, conflictWith: parentFile },
      });
    }
    const childFile = firstDescendant.get(key);
    if (childFile) throw new UserError(`Build output ${output} conflicts with file ${childFile}.`, {
      code: 'BUILD_OUTPUT_CONFLICT', context: { outputPath: output, conflictWith: childFile },
    });

    outputs.set(key, output);
    for (let index = 1; index < segments.length; index++) {
      const parent = segments.slice(0, index).join('/').toLowerCase();
      if (!firstDescendant.has(parent)) firstDescendant.set(parent, output);
    }
  };
  add(prefixBasePath(manifest.basePath, '/__vjsrouter').slice(1));
  for (const route of manifest.routes) add(route.output);
  add('404.html');
  for (const asset of manifest.assets) add(asset.output);
}

async function acquireBuildLock(outputDirectory: string): Promise<BuildLock> {
  const lockDirectory = path.join(path.dirname(outputDirectory), `.vjsrouter-build-lock-${path.basename(outputDirectory)}`);
  try {
    await mkdir(lockDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      let hint = '';
      try {
        const parsed: unknown = JSON.parse(await readFile(path.join(lockDirectory, 'transaction.json'), 'utf8'));
        if (typeof parsed === 'object' && parsed !== null && 'outputDirectory' in parsed &&
            'stagingDirectory' in parsed && 'backupDirectory' in parsed) {
          const plan = parsed as Record<string, unknown>;
          if (typeof plan.outputDirectory === 'string' && typeof plan.stagingDirectory === 'string' &&
              typeof plan.backupDirectory === 'string') {
            hint = ` Recorded recovery paths: output=${plan.outputDirectory}; staging=${plan.stagingDirectory}; backup=${plan.backupDirectory}.`;
          }
        }
      } catch { /* A partial lock has no complete recovery plan. */ }
      throw new UserError(
        `A build for ${outputDirectory} is already running or left an interrupted lock at ${lockDirectory}. ` +
        `If no build is active, remove that lock directory and retry only after checking transaction.json for recovery paths and restoring a missing previous output.${hint}`,
        { cause: error, code: 'BUILD_LOCKED', context: { outputDirectory, lockDirectory } },
      );
    }
    throw new UserError(`Could not create build lock at ${lockDirectory}: ${describeError(error)}.`, {
      cause: error, code: 'BUILD_FAILED', context: { outputDirectory, lockDirectory, operation: 'create-lock' },
    });
  }

  try {
    await writeFile(path.join(lockDirectory, 'owner.json'),
      `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    let cause: unknown = error;
    let operation = 'write-lock-metadata';
    let message = `Could not write build lock metadata at ${lockDirectory}: ${describeError(error)}.`;
    try {
      await rm(lockDirectory, { recursive: true, force: true });
    } catch (cleanupError) {
      message = `Could not write lock metadata or clean up the incomplete build lock at ${lockDirectory}.`;
      cause = new AggregateError([error, cleanupError], message);
      operation = 'cleanup-incomplete-lock';
    }
    throw new UserError(message, { cause, code: 'BUILD_FAILED', context: { outputDirectory, lockDirectory, operation } });
  }
  return { directory: lockDirectory };
}

async function replaceOutput(staging: string, outputDirectory: string, buildLock: BuildLock): Promise<void> {
  const backup = path.join(path.dirname(outputDirectory), `.vjsrouter-backup-${randomUUID()}`);
  let outputExists: boolean;
  try {
    outputExists = await exists(outputDirectory);
  } catch (error) {
    throw error;
  }
  let backupCreated = false;
  const transaction: PromotionRecoveryPlan = {
    phase: 'promotion-prepared', outputDirectory, stagingDirectory: staging,
    backupDirectory: backup, previousOutputExists: outputExists,
  };
  try {
    await writeFile(path.join(buildLock.directory, 'transaction.json'), `${JSON.stringify(transaction, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    throw new UserError(`Could not write promotion recovery metadata for ${outputDirectory}: ${describeError(error)}.`, {
      cause: error, code: 'BUILD_FAILED', context: { outputDirectory, operation: 'write-recovery-plan' },
    });
  }

  if (outputExists) {
    let info: Awaited<ReturnType<typeof lstat>>;
    try {
      info = await lstat(outputDirectory);
    } catch (error) {
      throw new UserError(`Could not inspect existing build output ${outputDirectory}: ${describeError(error)}.`, {
        cause: error, code: 'BUILD_FAILED', context: { outputDirectory, operation: 'inspect-output' },
      });
    }
    if (info.isSymbolicLink()) throw new UserError(`Refusing to replace a symlink at ${outputDirectory}.`, {
      code: 'BUILD_OUTPUT_CONFLICT', context: { outputDirectory, reason: 'symlink' },
    });
    if (!info.isDirectory()) throw new UserError(`Refusing to replace a non-directory at ${outputDirectory}.`, {
      code: 'BUILD_OUTPUT_CONFLICT', context: { outputDirectory, reason: 'not-directory' },
    });
    try {
      await rename(outputDirectory, backup);
      backupCreated = true;
    } catch (error) {
      throw new UserError(`Could not move current build output ${outputDirectory} to backup ${backup}: ${describeError(error)}. The existing output was not replaced.`, {
        cause: error, code: 'BUILD_FAILED', context: { outputDirectory, backupDirectory: backup, operation: 'backup-existing-output' },
      });
    }
  }

  try {
    await rename(staging, outputDirectory);
  } catch (promotionError) {
    if (backupCreated) {
      try {
        await rename(backup, outputDirectory);
      } catch (rollbackError) {
        const message = `Could not promote the new build or restore the previous output. The previous output remains at ${backup}.`;
        throw new UserError(message, {
          cause: new AggregateError([promotionError, rollbackError], message), code: 'BUILD_FAILED',
          context: { outputDirectory, backupDirectory: backup, operation: 'promotion-and-rollback' },
        });
      }
    }
    throw new UserError(`Could not promote the staged build to ${outputDirectory}: ${describeError(promotionError)}.`, {
      cause: promotionError, code: 'BUILD_FAILED', context: { outputDirectory, operation: 'promotion' },
    });
  }

  if (backupCreated) {
    try {
      await rm(backup, { recursive: true, force: true });
    } catch (error) {
      throw new UserError(`The new build is active at ${outputDirectory}, but the previous-output backup could not be removed: ${backup}.`, {
        cause: error, code: 'BUILD_FAILED', context: { outputDirectory, backupDirectory: backup, operation: 'cleanup-backup' },
      });
    }
  }
}

export async function buildSite(projectDirectory: string): Promise<BuildResult> {
  const projectRoot = path.resolve(projectDirectory);
  const initialConfig = await configFingerprint(projectRoot);
  const manifest = await discoverSite(projectRoot);
  const outputDirectory = manifest.outputDirectory;
  assertNoOutputCollisions(manifest);

  const outputParent = path.dirname(outputDirectory);
  try {
    await mkdir(outputParent, { recursive: true });
  } catch (error) {
    throw new UserError(`Could not prepare build output directory ${outputParent}: ${describeError(error)}.`, {
      cause: error, code: 'BUILD_FAILED', context: { outputDirectory, outputParent, operation: 'prepare-output-parent' },
    });
  }
  const buildLock = await acquireBuildLock(outputDirectory);
  let staging: string | undefined;
  let buildFailed = false;
  let buildError: unknown;
  try {
    try {
      try {
        staging = await mkdtemp(path.join(outputParent, '.vjsrouter-build-'));
      } catch (error) {
        throw new UserError(`Could not create build staging directory under ${outputParent}: ${describeError(error)}.`, {
          cause: error, code: 'BUILD_FAILED', context: { outputDirectory, outputParent, operation: 'create-staging' },
        });
      }
      const pageFingerprints = new Map<string, FileFingerprint>();
      const assetFingerprints: FileFingerprint[] = [];
      const readPageSource = createPageSourceReader(manifest, pageFingerprints);
      for (const route of manifest.routes) {
        const html = await renderSourcePage(manifest, route.source, readPageSource);
        await writeOutput(staging, route.output, rewriteHtmlUrls(html, manifest.basePath));
      }
      const notFound = await renderNotFound(manifest, readPageSource);
      await writeOutput(staging, '404.html', rewriteHtmlUrls(notFound, manifest.basePath));
      await copyPublicAssets(staging, manifest, assetFingerprints);
      await verifyInputFingerprints([...pageFingerprints.values(), ...assetFingerprints]);
      await verifyStableManifest(projectRoot, manifest, initialConfig);
      await replaceOutput(staging, outputDirectory, buildLock);
    } catch (error) {
      buildFailed = true;
      buildError = error;
    }
    if (staging) {
      try {
        await rm(staging, { recursive: true, force: true });
      } catch (error) {
        if (buildFailed) {
          const cause = new AggregateError([buildError, error], `Build failed and its staging directory could not be removed: ${staging}.`);
          buildError = new UserError(cause.message, {
            cause, code: 'BUILD_FAILED', context: { outputDirectory, stagingDirectory: staging, operation: 'cleanup-staging' },
          });
        } else {
          buildError = new UserError(`The build completed, but its staging directory could not be removed: ${staging}.`, {
            cause: error, code: 'BUILD_FAILED', context: { outputDirectory, stagingDirectory: staging, operation: 'cleanup-staging' },
          });
        }
        buildFailed = true;
      }
    }
  } finally {
    try {
      await rm(buildLock.directory, { recursive: true, force: true });
    } catch (error) {
      const message = `The build output may be complete, but its lock could not be removed: ${buildLock.directory}.`;
      const cause = buildFailed ? new AggregateError([buildError, error], message) : error;
      buildError = new UserError(message, {
        cause, code: 'BUILD_FAILED', context: { outputDirectory, lockDirectory: buildLock.directory, operation: 'cleanup-lock' },
      });
      buildFailed = true;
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
      let css: string;
      try {
        css = await readFile(path.join(manifest.publicDirectory, asset.source), 'utf8');
      } catch (error) {
        throw publicAssetReadFailure(asset.source, 'check-css', error);
      }
      rewriteCssUrls(css, manifest.basePath);
    }
  }
  return manifest;
}
