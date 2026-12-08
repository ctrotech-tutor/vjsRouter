import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const isWindows = process.platform === 'win32';
const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['test'], {
  cwd: process.cwd(),
  encoding: 'utf8',
  maxBuffer: 40 * 1024 * 1024,
  windowsHide: true,
  shell: isWindows,
});
const stdout = result.stdout ?? '';
const stderr = result.stderr ?? '';
process.stdout.write(stdout);
process.stderr.write(stderr);

if (result.error) {
  console.error(`Could not start the npm test command: ${result.error.stack ?? result.error.message}`);
  process.exitCode = 1;
} else if (result.signal) {
  console.error(`npm test terminated by ${result.signal}.`);
  process.exitCode = 1;
} else if (result.status !== 0) {
  const output = `${stdout}\n${stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
  const lines = output.split(/\r?\n/);
  const failures = [];
  const failureStart = /^(?:not ok \d+ - |✖\s+(?:subtest:\s*)?)/;
  const summaryStart = /^(?:1\.\.\d+|(?:#|ℹ)\s+(?:tests|suites|pass|fail|cancelled|skipped|todo)\b)/;

  for (let index = 0; index < lines.length; index += 1) {
    if (!failureStart.test(lines[index])) continue;
    const block = [lines[index]];
    for (let next = index + 1; next < lines.length && block.length < 24; next += 1) {
      if (failureStart.test(lines[next]) || summaryStart.test(lines[next])) break;
      block.push(lines[next]);
    }
    failures.push(block.join('\n').trim());
  }

  const details = failures.length > 0
    ? failures.slice(0, 8).join('\n\n')
    : lines.slice(-80).join('\n');
  const markdown = `### Cross-platform npm test failure\n\n\`npm test\` exited ${result.status ?? 'without a status'}${result.signal ? ` (${result.signal})` : ''}.\n\n\`\`\`text\n${details.slice(0, 12000)}\n\`\`\`\n`;
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) fs.appendFileSync(summaryPath, markdown);

  const annotation = details.slice(0, 6000)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  process.stdout.write(`::error title=npm test failure::${annotation}\n`);
  process.exitCode = result.status ?? 1;
}
