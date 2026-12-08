import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import fsPromises from 'node:fs/promises';

const originalRename = fsPromises.rename;
const originalRemove = fsPromises.rm;
const originalWriteFile = fsPromises.writeFile;
const outputDirectory = process.env.VJSROUTER_TEST_RENAME_FAILURE_OUTPUT;
const failPromotion = process.env.VJSROUTER_TEST_FAIL_PROMOTION === '1';
const failRollback = process.env.VJSROUTER_TEST_FAIL_ROLLBACK === '1';
const failBackupMove = process.env.VJSROUTER_TEST_FAIL_BACKUP_MOVE === '1';
const failBackupCleanup = process.env.VJSROUTER_TEST_FAIL_BACKUP_CLEANUP === '1';
const crashAfterBackupMove = process.env.VJSROUTER_TEST_CRASH_AFTER_BACKUP_MOVE === '1';
const crashAfterPromotion = process.env.VJSROUTER_TEST_CRASH_AFTER_PROMOTION === '1';
const failRecoveryMetadata = process.env.VJSROUTER_TEST_FAIL_RECOVERY_METADATA === '1';

if (outputDirectory && (failPromotion || failRollback || failBackupMove || failBackupCleanup || crashAfterBackupMove || crashAfterPromotion || failRecoveryMetadata)) {
  fsPromises.rename = async (source, destination) => {
    const sourcePath = path.resolve(source);
    const destinationPath = path.resolve(destination);
    const sourceName = path.basename(sourcePath);
    const destinationName = path.basename(destinationPath);
    const isPromotion = sourceName.startsWith('.vjsrouter-build-');
    const isRollback = sourceName.startsWith('.vjsrouter-backup-');
    const isBackupMove = sourcePath === outputDirectory && destinationName.startsWith('.vjsrouter-backup-');
    if ((destinationPath === outputDirectory && ((failPromotion && isPromotion) || (failRollback && isRollback))) ||
      (failBackupMove && isBackupMove)) {
      const failure = new Error(`Injected rename failure for ${sourcePath} -> ${destinationPath}.`);
      Object.assign(failure, { code: 'EIO' });
      throw failure;
    }
    await originalRename(source, destination);
    if (crashAfterBackupMove && isBackupMove) process.exit(86);
    if (crashAfterPromotion && destinationPath === outputDirectory && isPromotion) process.exit(87);
  };
  fsPromises.rm = async (target, options) => {
    if (failBackupCleanup && path.basename(path.resolve(target)).startsWith('.vjsrouter-backup-')) {
      const failure = new Error(`Injected backup cleanup failure for ${path.resolve(target)}.`);
      Object.assign(failure, { code: 'EIO' });
      throw failure;
    }
    return originalRemove(target, options);
  };
  fsPromises.writeFile = async (target, contents, options) => {
    if (failRecoveryMetadata && path.basename(path.resolve(target)) === 'transaction.json') {
      const failure = new Error(`Injected recovery-metadata write failure for ${path.resolve(target)}.`);
      Object.assign(failure, { code: 'EIO' });
      throw failure;
    }
    return originalWriteFile(target, contents, options);
  };
  syncBuiltinESMExports();
}
