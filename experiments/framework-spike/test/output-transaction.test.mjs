import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promoteOutput, withStagedOutput } from '../scripts/framework/output-transaction.mjs';

async function sandbox(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-output-transaction-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function put(directory, name, content) {
  const target = path.join(directory, name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

async function assertNoTransientEntries(parent, outputName) {
  const entries = await readdir(parent);
  assert.equal(entries.some((entry) => entry.startsWith(`.${outputName}.stage-`)), false);
  assert.equal(entries.includes(`${outputName}.lock`), false);
}

test('publishes a complete staged tree and removes the previous tree only afterward', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  await put(output, 'old.txt', 'previous build');

  await withStagedOutput(output, async (stage) => {
    await put(stage, 'index.html', 'complete new build');
    await put(stage, 'assets/site.css', 'styles');
  });

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'complete new build');
  assert.equal(await readFile(path.join(output, 'assets/site.css'), 'utf8'), 'styles');
  await assert.rejects(readFile(path.join(output, 'old.txt')),{ code: 'ENOENT' });
  await assertNoTransientEntries(parent, 'dist');
});

test('a render or build failure leaves old output byte-for-byte intact and clears staging', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  await put(output, 'index.html', 'previous output');

  await assert.rejects(withStagedOutput(output, async (stage) => {
    await put(stage, 'partial.html', 'unfinished');
    throw new Error('injected render failure');
  }), /injected render failure/);

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous output');
  await assert.rejects(readFile(path.join(output, 'partial.html')),{ code: 'ENOENT' });
  await assertNoTransientEntries(parent, 'dist');
});

test('a failed promotion rolls back the old output and leaves a clear error', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  const stage = path.join(parent, '.dist.stage-test');
  await put(output, 'index.html', 'previous output');
  await put(stage, 'index.html', 'new output');
  let failPromotion = true;

  await assert.rejects(promoteOutput(stage, output, {
    rename: async (from, to) => {
      if (from === stage && failPromotion) {
        failPromotion = false;
        const error = new Error('injected promotion failure');
        error.code = 'EIO';
        throw error;
      }
      return rename(from, to);
    },
  }), /previous output was restored/);

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'previous output');
  assert.equal(await readFile(path.join(stage, 'index.html'), 'utf8'), 'new output');
  assert.deepEqual((await readdir(parent)).filter((name) => name.includes('.backup-')), []);
});

test('failed promotion and failed rollback preserve the old backup, stage, and recovery lock', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  await put(output, 'index.html', 'previous output');
  let stageSeen;
  let renameCount = 0;

  await assert.rejects(withStagedOutput(output, async (stage) => {
    stageSeen = stage;
    await put(stage, 'index.html', 'new output');
  }, {
    rename: async (from, to) => {
      renameCount += 1;
      if (renameCount === 2 || renameCount === 3) {
        const error = new Error(renameCount === 2 ? 'promotion failure' : 'rollback failure');
        error.code = 'EIO';
        throw error;
      }
      return rename(from, to);
    },
  }), (error) => {
    assert.equal(error.preserveRecoveryState, true);
    assert.match(error.message, /Previous output is preserved at .*\.backup-/);
    return true;
  });

  const entries = await readdir(parent);
  const backupName = entries.find((entry) => entry.startsWith('dist.backup-'));
  assert.ok(backupName, 'the backed-up prior output remains available for manual recovery');
  assert.equal(await readFile(path.join(parent, backupName, 'index.html'), 'utf8'), 'previous output');
  assert.equal(await readFile(path.join(stageSeen, 'index.html'), 'utf8'), 'new output');
  assert.ok(entries.includes('dist.lock'), 'the recovery lock prevents an unsafe retry');
});

test('backup cleanup failure reports that the new output is already live and keeps the backup', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  const stage = path.join(parent, '.dist.stage-test');
  await put(output, 'index.html', 'previous output');
  await put(stage, 'index.html', 'new output');

  await assert.rejects(promoteOutput(stage, output, {
    rm: async () => {
      const error = new Error('injected backup cleanup failure');
      error.code = 'EIO';
      throw error;
    },
  }), /New output is live at .*recoverable backup remains at/);

  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'new output');
  const backupName = (await readdir(parent)).find((entry) => entry.startsWith('dist.backup-'));
  assert.ok(backupName);
  assert.equal(await readFile(path.join(parent, backupName, 'index.html'), 'utf8'), 'previous output');
});

test('rejects output files and symlinks without modifying their targets', async (t) => {
  const parent = await sandbox(t);
  const fileOutput = path.join(parent, 'file-output');
  await writeFile(fileOutput, 'keep this file');
  await assert.rejects(withStagedOutput(fileOutput, async () => {}), /not a directory/);
  assert.equal(await readFile(fileOutput, 'utf8'), 'keep this file');

  const realOutput = path.join(parent, 'real-output');
  const symlinkOutput = path.join(parent, 'linked-output');
  await put(realOutput, 'index.html', 'safe target');
  await symlink(realOutput, symlinkOutput, 'junction');
  await assert.rejects(withStagedOutput(symlinkOutput, async () => {}), /Refusing to replace symlink/);
  assert.equal(await readFile(path.join(realOutput, 'index.html'), 'utf8'), 'safe target');
});

test('serializes same-target builds with an exclusive lock', async (t) => {
  const parent = await sandbox(t);
  const output = path.join(parent, 'dist');
  let releaseProducer;
  let producerStarted;
  const started = new Promise((resolve) => { producerStarted = resolve; });
  const release = new Promise((resolve) => { releaseProducer = resolve; });
  const firstBuild = withStagedOutput(output, async (stage) => {
    await put(stage, 'index.html', 'first build');
    producerStarted();
    await release;
  });
  await started;

  await assert.rejects(withStagedOutput(output, async () => {}), /Another build owns .*dist\.lock/);
  releaseProducer();
  await firstBuild;
  assert.equal(await readFile(path.join(output, 'index.html'), 'utf8'), 'first build');
  await assertNoTransientEntries(parent, 'dist');
});
