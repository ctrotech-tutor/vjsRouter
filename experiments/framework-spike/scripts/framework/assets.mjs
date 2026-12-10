import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function listPublicFiles(directory, relativeDirectory = '') {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (cause) {
    if (cause.code === 'ENOENT' && relativeDirectory === '') return [];
    throw cause;
  }
  const files = [];
  for (const entry of entries) {
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await listPublicFiles(path.join(directory, entry.name), relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    } else if (entry.isSymbolicLink()) {
      throw new Error(`Public asset "${relativePath}" is a symbolic link; the static asset graph requires regular files.`);
    }
  }
  return files;
}

export function collectCssModuleFiles(vite, projectRoot) {
  const files = new Set();
  for (const id of vite.moduleGraph.idToModuleMap.keys()) {
    const file = id.split('?')[0];
    if (file.endsWith('.module.css')) files.add(path.resolve(file));
  }
  return [...files].sort((left, right) => left < right ? -1 : left > right ? 1 : 0).map((file) => {
    const relative = path.relative(projectRoot, file);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`CSS module is outside the project root: ${file}`);
    }
    return relative.split(path.sep).join('/');
  });
}

/** Remove Vite's empty JS entry shims; this static experiment emits CSS, not client code. */
export async function removeCssModuleShims(outputDirectory) {
  const manifestPath = path.join(outputDirectory, '.vite', 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  let changed = false;
  for (const entry of Object.values(manifest)) {
    if (!entry.src?.endsWith('.module.css') || !entry.file?.endsWith('.js')) continue;
    const target = path.resolve(outputDirectory, ...entry.file.split('/'));
    const relative = path.relative(outputDirectory, target);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`Vite CSS-module shim escapes the build output: ${entry.file}`);
    }
    const contents = await readFile(target, 'utf8');
    if (contents.trim() !== '') {
      throw new Error(`Expected Vite CSS-module entry ${entry.src} to emit only an empty JavaScript shim.`);
    }
    await unlink(target);
    delete entry.file;
    changed = true;
  }
  if (changed) await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}${String.fromCharCode(10)}`);
}

/** Fail the build rather than let Vite overwrite a colliding public asset. */
export async function assertNoPublicAssetCollisions(publicDirectory, outputDirectory) {
  const manifestPath = path.join(outputDirectory, '.vite', 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const generatedFiles = new Map([['.vite/manifest.json', 'Vite build manifest']]);
  const addGeneratedFile = (file, source) => {
    if (typeof file === 'string') generatedFiles.set(file.split(path.sep).join('/'), source);
  };

  const entries = Object.entries(manifest);
  for (const [manifestKey, entry] of entries) {
    addGeneratedFile(entry.file, entry.src ?? manifestKey);
  }
  for (const [manifestKey, entry] of entries) {
    const source = entry.src ?? manifestKey;
    for (const file of entry.css ?? []) {
      if (!generatedFiles.has(file)) addGeneratedFile(file, source);
    }
    for (const file of entry.assets ?? []) {
      if (!generatedFiles.has(file)) addGeneratedFile(file, source);
    }
  }

  const publicFiles = await listPublicFiles(publicDirectory);
  const collisions = publicFiles
    .filter((file) => generatedFiles.has(file))
    .sort()
    .map((file) => `- public file "${file}" conflicts with generated output from ${generatedFiles.get(file)}`);
  if (collisions.length > 0) {
    throw new Error(`Public assets collide with Vite build outputs:\n${collisions.join('\n')}`);
  }
}

export async function readStylesheets(outputDirectory) {
  const manifestPath = path.join(outputDirectory, '.vite', 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const entry = manifest['src/app/site.css'];
  if (!entry?.file || !entry.file.endsWith('.css')) {
    throw new Error('Vite manifest does not contain the built CSS entry src/app/site.css.');
  }
  const files = new Set();
  for (const item of Object.values(manifest)) {
    if (item.file?.endsWith('.css')) files.add(item.file);
    for (const stylesheet of item.css ?? []) files.add(stylesheet);
  }
  return [...files].sort().map((file) => `/${file.split(path.sep).join('/')}`);
}
