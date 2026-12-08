import { spawnSync } from 'node:child_process';

const repeatOption = process.argv[2];
const repeatCount = repeatOption === undefined ? 3 : Number(repeatOption);
if (!Number.isSafeInteger(repeatCount) || repeatCount < 1 || repeatCount > 20) {
  console.error('Usage: node scripts/stress.mjs [repeat-count: 1..20]');
  process.exitCode = 2;
} else {
  const selectedTests = [
    'records recoverable paths for abrupt exits before and after output promotion',
    'serializes overlapping builds targeting the same output directory',
    'server close ends active event streams before waiting for connections',
    'development server drops TCP connections beyond its configured ceiling',
    'watcher retries failed fs.watch setup with bounded backoff and resumes updates',
    'watcher reconnects after an fs.watch runtime error and observes config changes again',
    'watcher converges after rapid nested edits and close prevents later updates',
  ];
  const namePattern = `^(${selectedTests.join('|')})$`;
  const args = ['--test', `--test-name-pattern=${namePattern}`, 'test/product.test.mjs'];

  for (let run = 1; run <= repeatCount; run += 1) {
    console.log(`\nStress pass ${run}/${repeatCount} (${selectedTests.length} lifecycle/race cases)`);
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) {
      console.error(`Could not start Node test runner: ${result.error.message}`);
      process.exitCode = 1;
      break;
    }
    if (result.signal) {
      console.error(`Node test runner terminated by ${result.signal}.`);
      process.exitCode = 1;
      break;
    }
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
    const summaryLines = result.stdout.split(/\r?\n/).map((line) => line.trim());
    const tapPrefix = '(?:#|ℹ)';
    const testsLine = new RegExp(`^${tapPrefix}\\s+tests\\s+(\\d+)$`);
    const passLine = new RegExp(`^${tapPrefix}\\s+pass\\s+(\\d+)$`);
    const failLine = new RegExp(`^${tapPrefix}\\s+fail\\s+(\\d+)$`);
    const testsRun = summaryLines.map((line) => testsLine.exec(line)).find(Boolean)?.[1];
    const testsPassed = summaryLines.map((line) => passLine.exec(line)).find(Boolean)?.[1];
    const testsFailed = summaryLines.map((line) => failLine.exec(line)).find(Boolean)?.[1];
    if (testsRun !== String(selectedTests.length) || testsPassed !== String(selectedTests.length) || testsFailed !== '0') {
      console.error(`Stress pass ${run} did not execute and pass all ${selectedTests.length} selected tests.`);
      process.exitCode = 1;
      break;
    }
  }
}
