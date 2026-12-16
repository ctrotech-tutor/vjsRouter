import { randomUUID } from 'node:crypto';
import { lstat, rename } from 'node:fs/promises';
import path from 'node:path';
import { loadProjectConfig } from '../config.ts';
import { UserError } from '../errors.ts';
import { readProjectFile } from '../fs/project-file.ts';

interface PromotionRecoveryPlan {
  readonly outputDirectory: string;
  readonly stagingDirectory: string;
  readonly backupDirectory: string;
  readonly previousOutputExists: boolean;
}

interface RecoveryState {
  readonly lockDirectory: string;
  readonly outputDirectory: string;
  readonly transaction: PromotionRecoveryPlan | null;
  readonly outputExists: boolean;
  readonly stagingExists: boolean;
  readonly backupExists: boolean;
}

const help = `Usage: vjsrouter recover [options]

Inspect or recover an interrupted static build. This command never guesses whether a build is still running.

Options:
  --restore-previous   Restore a recorded previous output when the output path is missing
  --keep-current       Keep the current output and archive the stale lock metadata
  --confirm-no-build   Confirm that no vjsRouter build is currently running
  -h, --help           Show this message

Run without an action to inspect the lock and recovery paths. Recovery actions preserve the
lock metadata in a .vjsrouter-recovered-lock-* directory; staging and backup trees are not deleted.
`;

function recoveryError(message: string, context: Readonly<Record<string, string>> = {}): UserError {
  return new UserError(message, { code: 'BUILD_RECOVERY', context });
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function inspectDirectory(target: string, description: string): Promise<boolean> {
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw recoveryError(`Refusing build recovery because ${description} is not a regular directory: ${target}.`, {
        path: target,
        role: description,
      });
    }
    return true;
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (isMissing(error)) return false;
    throw recoveryError(`Could not inspect ${description} at ${target}: ${error instanceof Error ? error.message : String(error)}.`, {
      path: target,
      role: description,
    });
  }
}

function parseTransaction(value: unknown, expectedOutput: string, lockDirectory: string): PromotionRecoveryPlan {
  if (typeof value !== 'object' || value === null ||
      !('phase' in value) || value.phase !== 'promotion-prepared' ||
      !('outputDirectory' in value) || typeof value.outputDirectory !== 'string' ||
      !('stagingDirectory' in value) || typeof value.stagingDirectory !== 'string' ||
      !('backupDirectory' in value) || typeof value.backupDirectory !== 'string' ||
      !('previousOutputExists' in value) || typeof value.previousOutputExists !== 'boolean') {
    throw recoveryError(`The build recovery metadata is malformed: ${path.join(lockDirectory, 'transaction.json')}.`, {
      path: path.join(lockDirectory, 'transaction.json'),
      role: 'transaction-metadata',
    });
  }

  const outputDirectory = path.resolve(value.outputDirectory);
  const stagingDirectory = path.resolve(value.stagingDirectory);
  const backupDirectory = path.resolve(value.backupDirectory);
  const parentDirectory = path.dirname(expectedOutput);
  const stagingName = path.basename(stagingDirectory);
  const backupName = path.basename(backupDirectory);
  if (outputDirectory !== expectedOutput ||
      path.dirname(stagingDirectory) !== parentDirectory || !stagingName.startsWith('.vjsrouter-build-') ||
      stagingName === '.vjsrouter-build-' ||
      path.dirname(backupDirectory) !== parentDirectory || !/^\.vjsrouter-backup-[a-f0-9-]{36}$/i.test(backupName) ||
      stagingDirectory === expectedOutput || backupDirectory === expectedOutput || stagingDirectory === backupDirectory) {
    throw recoveryError('The build recovery metadata contains paths outside the configured output transaction; no files were changed.', {
      path: path.join(lockDirectory, 'transaction.json'),
      role: 'transaction-metadata',
    });
  }

  return {
    outputDirectory,
    stagingDirectory,
    backupDirectory,
    previousOutputExists: value.previousOutputExists,
  };
}

async function readRecoveryState(projectRoot: string): Promise<RecoveryState | null> {
  const config = await loadProjectConfig(projectRoot);
  const outputDirectory = config.outputPath;
  const lockDirectory = path.join(path.dirname(outputDirectory), `.vjsrouter-build-lock-${path.basename(outputDirectory)}`);
  if (!await inspectDirectory(lockDirectory, 'build lock')) return null;

  let transactionText: string;
  try {
    transactionText = await readProjectFile(lockDirectory, 'transaction.json');
  } catch (error) {
    if (isMissing(error)) {
      return {
        lockDirectory,
        outputDirectory,
        transaction: null,
        outputExists: await inspectDirectory(outputDirectory, 'current output'),
        stagingExists: false,
        backupExists: false,
      };
    }
    throw recoveryError(`Could not safely read build recovery metadata from ${lockDirectory}: ${error instanceof Error ? error.message : String(error)}.`, {
      path: lockDirectory,
      role: 'transaction-metadata',
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(transactionText);
  } catch (error) {
    throw recoveryError(`The build recovery metadata is not valid JSON: ${path.join(lockDirectory, 'transaction.json')}.`, {
      path: path.join(lockDirectory, 'transaction.json'),
      role: 'transaction-metadata',
    });
  }
  const transaction = parseTransaction(parsed, outputDirectory, lockDirectory);
  const [outputExists, stagingExists, backupExists] = await Promise.all([
    inspectDirectory(outputDirectory, 'current output'),
    inspectDirectory(transaction.stagingDirectory, 'staging output'),
    inspectDirectory(transaction.backupDirectory, 'previous-output backup'),
  ]);

  return { lockDirectory, outputDirectory, transaction, outputExists, stagingExists, backupExists };
}

function printState(state: RecoveryState): void {
  console.log(`Interrupted build lock: ${state.lockDirectory}`);
  console.log(`Configured output: ${state.outputDirectory} (${state.outputExists ? 'present' : 'missing'})`);
  if (!state.transaction) {
    console.log('No transaction recovery plan was recorded. No paths will be inferred or removed.');
    if (state.outputExists) {
      console.log('After confirming no build is active, `vjsrouter recover --keep-current --confirm-no-build` can archive the lock metadata without changing the output.');
    }
    return;
  }
  console.log(`Staging tree: ${state.transaction.stagingDirectory} (${state.stagingExists ? 'present' : 'missing'})`);
  console.log(`Previous-output backup: ${state.transaction.backupDirectory} (${state.backupExists ? 'present' : 'missing'})`);
  console.log(`Previous output existed before promotion: ${state.transaction.previousOutputExists ? 'yes' : 'no'}`);

  if (state.transaction.previousOutputExists && !state.outputExists && state.backupExists) {
    console.log('The previous output can be restored without overwriting another tree.');
    console.log('After confirming no build is active, run `vjsrouter recover --restore-previous --confirm-no-build`.');
  } else if (state.outputExists) {
    console.log('Verify the current output before choosing it. Recovery actions preserve staging and backup trees.');
    console.log('After confirming no build is active, run `vjsrouter recover --keep-current --confirm-no-build` to archive the lock and unblock a later build.');
  } else {
    console.log('The available paths do not support an automatic restore. Inspect the listed trees before taking manual action.');
  }
}

async function archiveLock(lockDirectory: string): Promise<string> {
  const archive = path.join(path.dirname(lockDirectory), `.vjsrouter-recovered-lock-${randomUUID()}`);
  try {
    await rename(lockDirectory, archive);
  } catch (error) {
    throw recoveryError(`Could not archive the stale build lock at ${lockDirectory}: ${error instanceof Error ? error.message : String(error)}.`, {
      lockDirectory,
      archiveDirectory: archive,
      operation: 'archive-lock',
    });
  }
  return archive;
}

export async function runBuildRecovery(rawArguments: readonly string[], projectRoot: string): Promise<void> {
  let action: 'inspect' | 'restore-previous' | 'keep-current' = 'inspect';
  let confirmNoBuild = false;
  let showHelp = false;
  for (const argument of rawArguments) {
    if (argument === '--help' || argument === '-h') showHelp = true;
    else if (argument === '--confirm-no-build') confirmNoBuild = true;
    else if (argument === '--restore-previous' && action === 'inspect') action = 'restore-previous';
    else if (argument === '--keep-current' && action === 'inspect') action = 'keep-current';
    else throw new UserError(`Unknown or conflicting recover option: ${argument}.\n\n${help}`, {
      code: 'CLI_USAGE',
      context: { command: 'recover', argument },
    });
  }
  if (showHelp) {
    if (rawArguments.some((argument) => argument !== '--help' && argument !== '-h')) {
      throw new UserError(`Do not combine recover help with other options.\n\n${help}`, {
        code: 'CLI_USAGE', context: { command: 'recover', argument: '--help' },
      });
    }
    process.stdout.write(help);
    return;
  }
  if (action !== 'inspect' && !confirmNoBuild) {
    throw recoveryError('Confirm that no vjsRouter build is running before changing recovery state by adding --confirm-no-build.', {
      operation: action,
    });
  }

  const state = await readRecoveryState(projectRoot);
  if (!state) {
    console.log('No interrupted build lock was found for the configured output.');
    return;
  }
  if (action === 'inspect') {
    printState(state);
    return;
  }

  if (action === 'restore-previous') {
    if (!state.transaction?.previousOutputExists || !state.backupExists) {
      throw recoveryError('No recorded previous-output backup is available to restore; no files were changed.', {
        lockDirectory: state.lockDirectory,
        outputDirectory: state.outputDirectory,
        operation: action,
      });
    }
    if (state.outputExists) {
      throw recoveryError(`The output path already exists at ${state.outputDirectory}; refusing to overwrite it. Verify the current output and use --keep-current, or recover manually.`, {
        lockDirectory: state.lockDirectory,
        outputDirectory: state.outputDirectory,
        operation: action,
      });
    }
    try {
      await rename(state.transaction.backupDirectory, state.outputDirectory);
    } catch (error) {
      throw recoveryError(`Could not restore the previous output from ${state.transaction.backupDirectory}: ${error instanceof Error ? error.message : String(error)}. The lock and other recovery trees were preserved.`, {
        lockDirectory: state.lockDirectory,
        backupDirectory: state.transaction.backupDirectory,
        outputDirectory: state.outputDirectory,
        operation: 'restore-previous-output',
      });
    }
    let archive: string;
    try {
      archive = await archiveLock(state.lockDirectory);
    } catch (error) {
      throw recoveryError(`The previous output was restored to ${state.outputDirectory}, but the build lock could not be archived and remains at ${state.lockDirectory}: ${error instanceof Error ? error.message : String(error)}.`, {
        lockDirectory: state.lockDirectory,
        outputDirectory: state.outputDirectory,
        operation: 'archive-lock-after-restore',
      });
    }
    console.log(`Restored the previous output to ${state.outputDirectory}.`);
    console.log(`Archived the lock metadata at ${archive}; the staging tree, if present, was left untouched.`);
    return;
  }

  if (!state.outputExists) {
    throw recoveryError(`There is no current output at ${state.outputDirectory} to keep. Use --restore-previous if a previous-output backup is available.`, {
      lockDirectory: state.lockDirectory,
      outputDirectory: state.outputDirectory,
      operation: action,
    });
  }
  const archive = await archiveLock(state.lockDirectory);
  console.log(`Kept the current output at ${state.outputDirectory}.`);
  console.log(`Archived the lock metadata at ${archive}; backup and staging trees, if present, were left untouched for inspection.`);
}
