import { gzipSync, brotliCompressSync } from 'node:zlib';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const forbiddenBuiltins = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'crypto', 'dgram', 'dns', 'fs', 'http', 'https',
  'module', 'net', 'os', 'path', 'process', 'readline', 'stream', 'timers', 'tls', 'url', 'util', 'worker_threads', 'zlib',
]);

function outputItems(buildResult) {
  return Array.isArray(buildResult)
    ? buildResult.flatMap((result) => result?.output ?? [])
    : buildResult?.output ?? [];
}

function outputChunks(buildResult) {
  return outputItems(buildResult).filter((output) => output.type === 'chunk');
}

/** Validate the emitted browser graph, not just the source entrypoint's imports. */
export function assertBrowserBundle(buildResult, projectRoot) {
  const chunks = outputChunks(buildResult);
  if (chunks.length === 0) throw new Error('The client build did not emit a JavaScript bundle.');
  const absoluteProjectRoot = path.resolve(projectRoot).replaceAll('\\', '/').replace(/\/$/, '');
  const serverSource = `${absoluteProjectRoot}/src/app/`;
  for (const chunk of chunks) {
    for (const moduleId of Object.keys(chunk.modules ?? {})) {
      const normalizedId = moduleId.replaceAll('\\', '/');
      const builtinMatch = normalizedId.match(/^(?:node:)?([a-z][a-z0-9_-]*)(?:\/|$)/i);
      if (builtinMatch && forbiddenBuiltins.has(builtinMatch[1])) {
        throw new Error(`Browser bundle ${chunk.fileName} contains Node.js builtin ${moduleId}.`);
      }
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

async function publicFiles(directory, prefix = '') {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw cause;
  }
  const files = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Public asset "${relative}" is a symbolic link.`);
    if (entry.isDirectory()) files.push(...await publicFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

function normalizedOutputPath(outputDirectory, fileName) {
  const target = path.resolve(outputDirectory, ...fileName.split('/'));
  const relative = path.relative(outputDirectory, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Client output escapes the build directory: ${fileName}`);
  }
  return target;
}

/** Copy just the browser graph into the CSS/public build, preserving lazy chunks. */
export async function emitClientBundle(buildResult, { projectRoot, outputDirectory, publicDirectory, baseUrl = '/' }) {
  const chunks = outputChunks(buildResult);
  const entry = chunks.find((chunk) => chunk.isEntry && chunk.facadeModuleId
    && path.resolve(chunk.facadeModuleId) === path.resolve(projectRoot, 'src/client/entry.tsx'));
  if (!entry) throw new Error('The client build did not emit src/client/entry.tsx as an entry chunk.');

  const files = outputItems(buildResult).filter((item) => item.type === 'chunk'
    || (item.type === 'asset' && !item.fileName.endsWith('.css') && !item.fileName.startsWith('.vite/')));
  const publicNames = new Set(await publicFiles(publicDirectory));
  const emittedNames = new Set();
  for (const item of files) {
    const fileName = item.fileName.replaceAll('\\', '/');
    if (publicNames.has(fileName)) throw new Error(`Client bundle output "${fileName}" collides with a public asset.`);
    if (emittedNames.has(fileName)) throw new Error(`Client bundle emits duplicate output "${fileName}".`);
    emittedNames.add(fileName);
    const target = normalizedOutputPath(outputDirectory, fileName);
    await mkdir(path.dirname(target), { recursive: true });
    const content = item.type === 'chunk' ? item.code : item.source;
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    try {
      await writeFile(target, bytes, { flag: 'wx' });
    } catch (cause) {
      if (cause.code !== 'EEXIST') throw cause;
      const existing = await readFile(target);
      if (!existing.equals(bytes)) throw new Error(`Client output "${fileName}" conflicts with an existing generated asset.`, { cause });
    }
  }

  const scriptUrl = `${baseUrl}${entry.fileName.replaceAll('\\', '/')}`;
  const chunkSizes = chunks.map((chunk) => {
    const bytes = Buffer.from(chunk.code);
    return {
      file: chunk.fileName,
      raw: bytes.byteLength,
      gzip: gzipSync(bytes, { level: 9 }).byteLength,
      brotli: brotliCompressSync(bytes).byteLength,
      entry: chunk.isEntry,
      dynamicEntry: chunk.isDynamicEntry,
    };
  });
  const totals = chunkSizes.reduce((sum, chunk) => ({
    raw: sum.raw + chunk.raw,
    gzip: sum.gzip + chunk.gzip,
    brotli: sum.brotli + chunk.brotli,
  }), { raw: 0, gzip: 0, brotli: 0 });
  return { scriptUrl, chunks: chunkSizes, totals };
}
