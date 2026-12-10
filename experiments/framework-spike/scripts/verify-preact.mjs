import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

for (const [args, env] of [
  [['scripts/build.mjs', '--preact'], process.env],
    [['--test', 'test/build.test.mjs', 'test/route-graph.test.mjs', 'test/metadata.test.mjs'], { ...process.env, VJS_TEST_OUTPUT_DIR: 'dist-preact' }],
]) {
  const result = spawnSync(process.execPath, args, {
    cwd: projectRoot,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
