import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, 'dist');

async function collectFiles(directory, prefix = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectFiles(absolute, relative));
    else if (entry.isFile()) files.push(relative);
    else throw new Error(`Unsupported build output entry: ${relative}`);
  }
  return files;
}

async function digestOutput() {
  const digest = createHash('sha256');
  for (const relative of await collectFiles(outputDirectory)) {
    digest.update(relative);
    digest.update('\0');
    digest.update(await readFile(path.join(outputDirectory, ...relative.split('/'))));
    digest.update('\0');
  }
  return digest.digest('hex');
}

const before = await digestOutput();
const result = spawnSync(process.execPath, ['scripts/build.mjs'], {
  cwd: projectRoot,
  encoding: 'utf8',
  windowsHide: true,
});
if (result.error) throw result.error;
if (result.status !== 0) {
  process.stderr.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  process.exit(result.status ?? 1);
}
const after = await digestOutput();
assert.equal(after, before, 'repeated static builds must produce identical relative paths and bytes');
console.log(`Deterministic build verified (${after.slice(0, 12)}…).`);
