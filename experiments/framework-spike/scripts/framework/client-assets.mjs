import { readFile } from 'node:fs/promises';
import path from 'node:path';

const forbiddenBuiltins = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'fs', 'http', 'https',
  'module', 'net', 'os', 'path', 'process', 'readline', 'stream', 'timers', 'tls', 'url', 'util', 'worker_threads', 'zlib',
]);

function outputChunks(buildResult) {
  const outputs = Array.isArray(buildResult)
    ? buildResult.flatMap((result) => result?.output ?? [])
    : buildResult?.output ?? [];
  return outputs.filter((output) => output.type === 'chunk');
}

/** Validate the emitted browser graph, not just the source entrypoint's imports. */
export function assertBrowserBundle(buildResult, projectRoot) {
  const chunks = outputChunks(buildResult);
  if (chunks.length === 0) throw new Error('The client build did not emit a JavaScript bundle.');
  for (const chunk of chunks) {
    for (const moduleId of Object.keys(chunk.modules ?? {})) {
      const normalizedId = moduleId.replaceAll('\\', '/');
      const builtinMatch = normalizedId.match(/^(?:node:)?([a-z][a-z0-9_-]*)(?:\/|$)/i);
      if (builtinMatch && forbiddenBuiltins.has(builtinMatch[1])) {
        throw new Error(`Browser bundle ${chunk.fileName} contains Node.js builtin ${moduleId}.`);
      }
      const absoluteProjectRoot = path.resolve(projectRoot).replaceAll('\\', '/').replace(/\/$/, '');
      const serverSource = `${absoluteProjectRoot}/src/app/`;
      if (
        normalizedId.startsWith(`${absoluteProjectRoot}/scripts/`)
        || normalizedId.startsWith(`${absoluteProjectRoot}/test/`)
        || (normalizedId.startsWith(serverSource) && !/\.module\.css(?:\?|$)/.test(normalizedId))
      ) {
        throw new Error(`Browser bundle ${chunk.fileName} contains server/build-only module ${moduleId}.`);
      }
    }
  }
}

export async function readClientEntry(outputDirectory, baseUrl = '/') {
  const manifest = JSON.parse(await readFile(path.join(outputDirectory, '.vite', 'manifest.json'), 'utf8'));
  const entry = Object.values(manifest).find((item) => item.isEntry && item.src?.replaceAll('\\', '/') === 'src/client/entry.tsx');
  if (!entry?.file || !entry.file.endsWith('.js')) throw new Error('Vite manifest does not contain the client hydration entry.');
  const target = path.resolve(outputDirectory, ...entry.file.split('/'));
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Client entry escapes the build output: ${entry.file}`);
  }
  return `${baseUrl}${entry.file.split(path.sep).join('/')}`;
}
