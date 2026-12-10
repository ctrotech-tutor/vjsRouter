import { lstat, mkdir, mkdtemp, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';

async function inspectOutput(outputDirectory) {
  try {
    const info = await lstat(outputDirectory);
    if (info.isSymbolicLink()) throw new Error(`Refusing to replace symlinked build output: ${outputDirectory}`);
    if (!info.isDirectory()) throw new Error(`Build output must be a directory: ${outputDirectory}`);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Build into a sibling staging directory, then promote only after the callback succeeds. */
export async function withStagedOutput(outputDirectory, build, { rename: renamePath = rename } = {}) {
  if (typeof outputDirectory !== 'string' || !path.isAbsolute(outputDirectory)) {
    throw new TypeError('outputDirectory must be an absolute path.');
  }
  if (typeof build !== 'function') throw new TypeError('build must be a function.');

  const destination = path.resolve(outputDirectory);
  const parent = path.dirname(destination);
  const basename = path.basename(destination);
  if (!basename || basename === '.' || basename === '..') {
    throw new TypeError('outputDirectory must name a directory below its parent.');
  }

  const lockDirectory = `${destination}.lock`;
  try {
    await mkdir(lockDirectory);
  } catch (cause) {
    if (cause.code === 'EEXIST') {
      throw new Error(`Another build owns the output lock ${lockDirectory}.`, { cause });
    }
    throw new Error(`Unable to acquire build output lock ${lockDirectory}.`, { cause });
  }

  let stagingDirectory;
  let backupDirectory;
  let previousMoved = false;
  let promoted = false;
  let failure;
  try {
    await inspectOutput(destination);
    stagingDirectory = await mkdtemp(path.join(parent, `.vjsrouter-${basename}-stage-`));
    backupDirectory = `${stagingDirectory}.previous`;
    await build(stagingDirectory);

    const previousExists = await inspectOutput(destination);
    if (previousExists) {
      await renamePath(destination, backupDirectory);
      previousMoved = true;
    }
    try {
      await renamePath(stagingDirectory, destination);
      promoted = true;
    } catch (cause) {
      if (previousMoved) {
        try {
          await renamePath(backupDirectory, destination);
          previousMoved = false;
        } catch (restoreCause) {
          throw new Error(`Unable to promote staged output or restore previous output; recover from ${backupDirectory}.`, {
            cause: new AggregateError([cause, restoreCause], 'Build promotion and restoration failed.'),
          });
        }
      }
      throw new Error(`Unable to promote staged build output to ${destination}.`, { cause });
    }
    if (previousMoved) {
      try {
        await rm(backupDirectory, { recursive: true, force: true });
        previousMoved = false;
      } catch (cause) {
        throw new Error(`New output was promoted, but the previous output remains at ${backupDirectory}.`, { cause });
      }
    }
  } catch (error) {
    failure = error;
  }

  const cleanupErrors = [];
  if (stagingDirectory) {
    try {
      await rm(stagingDirectory, { recursive: true, force: true });
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  if (previousMoved && !promoted) {
    try {
      await renamePath(backupDirectory, destination);
      previousMoved = false;
    } catch (error) {
      cleanupErrors.push(new Error(`Previous build is preserved at ${backupDirectory}.`, { cause: error }));
    }
  }
  try {
    await rmdir(lockDirectory);
  } catch (error) {
    cleanupErrors.push(new Error(`Unable to remove build output lock ${lockDirectory}.`, { cause: error }));
  }

  if (failure && cleanupErrors.length > 0) {
    throw new AggregateError([failure, ...cleanupErrors], 'Build failed and cleanup was incomplete.');
  }
  if (failure) throw failure;
  if (cleanupErrors.length > 0) throw new AggregateError(cleanupErrors, 'Build completed but cleanup was incomplete.');
}
