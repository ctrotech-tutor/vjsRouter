import { lstat, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

async function inspectTarget(outputDirectory) {
  try {
    const stat = await lstat(outputDirectory);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to replace symlink output directory: ${outputDirectory}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`Output path exists but is not a directory: ${outputDirectory}`);
    }
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

async function removeIfPresent(target) {
  await rm(target, { recursive: true, force: true });
}

async function inspectStaging(stagingDirectory) {
  const stat = await lstat(stagingDirectory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`Staging output must be a real directory: ${stagingDirectory}`);
  }
}

/**
 * Replace a completed staging directory with rollback if promotion fails.
 * The staging directory must be a sibling of the output directory so both
 * renames stay on the same filesystem.
 */
export async function promoteOutput(stagingDirectory, outputDirectory, operations = {}) {
  const absoluteStage = path.resolve(stagingDirectory);
  const absoluteOutput = path.resolve(outputDirectory);
  if (path.dirname(absoluteStage) !== path.dirname(absoluteOutput)) {
    throw new Error('Staging and output directories must be siblings on the same filesystem.');
  }
  stagingDirectory = absoluteStage;
  outputDirectory = absoluteOutput;
  const renamePath = operations.rename ?? rename;
  const removePath = operations.rm ?? removeIfPresent;
  await inspectStaging(stagingDirectory);
  const exists = await inspectTarget(outputDirectory);
  const backupDirectory = `${outputDirectory}.backup-${randomUUID()}`;
  let movedOldOutput = false;

  if (exists) {
    await renamePath(outputDirectory, backupDirectory);
    movedOldOutput = true;
  }

  try {
    await renamePath(stagingDirectory, outputDirectory);
  } catch (promotionError) {
    if (!movedOldOutput) throw promotionError;
    try {
      await renamePath(backupDirectory, outputDirectory);
      movedOldOutput = false;
    } catch (rollbackError) {
      const error = new AggregateError(
        [promotionError, rollbackError],
        `Could not publish staged output or restore the previous output. Previous output is preserved at ${backupDirectory}; staging remains at ${stagingDirectory}.`,
      );
      error.preserveRecoveryState = true;
      throw error;
    }
    throw new Error(`Could not publish staged output; the previous output was restored at ${outputDirectory}.`, {
      cause: promotionError,
    });
  }

  if (movedOldOutput) {
    try {
      await removePath(backupDirectory);
    } catch (cleanupError) {
      throw new Error(`New output is live at ${outputDirectory}, but old output cleanup failed; recoverable backup remains at ${backupDirectory}.`, {
        cause: cleanupError,
      });
    }
  }
}

/** Build in a sibling directory, then publish it as one recoverable transaction. */
export async function withStagedOutput(outputDirectory, produce, operations = {}) {
  const absoluteOutput = path.resolve(outputDirectory);
  const parentDirectory = path.dirname(absoluteOutput);
  const lockPath = `${absoluteOutput}.lock`;
  let lockHandle;
  let stagingDirectory;

  await mkdir(parentDirectory, { recursive: true });
  try {
    lockHandle = await open(lockPath, 'wx', 0o600);
    await lockHandle.writeFile(`${JSON.stringify({ pid: process.pid, output: absoluteOutput })}\n`);
  } catch (error) {
    if (lockHandle) {
      await lockHandle.close();
      await rm(lockPath, { force: true });
    }
    if (error?.code === 'EEXIST') {
      throw new Error(`Another build owns ${lockPath}; if no build is running, inspect and remove this stale lock before retrying.`);
    }
    throw error;
  }

  let preserveRecoveryState = false;
  let failure;
  let cleanupFailure;
  const cleanupPaths = [];
  try {
    stagingDirectory = await mkdtemp(path.join(parentDirectory, `.${path.basename(absoluteOutput)}.stage-`));
    await produce(stagingDirectory);
    await promoteOutput(stagingDirectory, absoluteOutput, operations);
    stagingDirectory = undefined;
  } catch (error) {
    failure = error;
    preserveRecoveryState = error?.preserveRecoveryState === true;
  }

  if (stagingDirectory && !preserveRecoveryState) {
    try {
      await removeIfPresent(stagingDirectory);
    } catch (error) {
      cleanupFailure = error;
      cleanupPaths.push(stagingDirectory);
    }
  }
  try {
    await lockHandle.close();
  } catch (error) {
    cleanupPaths.push(lockPath);
    cleanupFailure = cleanupFailure
      ? new AggregateError([cleanupFailure, error], 'Multiple output-transaction cleanup operations failed.')
      : error;
  }
  if (!preserveRecoveryState) {
    try {
      await rm(lockPath, { force: true });
    } catch (error) {
      cleanupPaths.push(lockPath);
      cleanupFailure = cleanupFailure
        ? new AggregateError([cleanupFailure, error], `Output cleanup failed; inspect ${lockPath}.`)
        : new Error(`Could not remove output lock ${lockPath}.`, { cause: error });
    }
  }

  if (failure && cleanupFailure) {
    throw new AggregateError([failure, cleanupFailure], `Build failed and cleanup was incomplete for ${absoluteOutput}.`);
  }
  if (failure) throw failure;
  if (cleanupFailure) {
    const locations = cleanupPaths.length > 0 ? cleanupPaths.join(', ') : parentDirectory;
    throw new Error(`Output was published at ${absoluteOutput}, but cleanup did not finish; inspect ${locations}.`, {
      cause: cleanupFailure,
    });
  }
}
