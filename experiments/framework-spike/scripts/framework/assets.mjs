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

function normalizeCssModuleFiles(files, projectRoot) {
  return [...files].sort((left, right) => left < right ? -1 : left > right ? 1 : 0).map((file) => {
    const relative = path.relative(projectRoot, file);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`CSS module is outside the project root: ${file}`);
    }
    return relative.split(path.sep).join('/');
  });
}

export function collectCssModuleFiles(vite, projectRoot) {
  const files = new Set();
  for (const id of vite.moduleGraph.idToModuleMap.keys()) {
    const file = id.split('?')[0];
    if (file.endsWith('.module.css')) files.add(path.resolve(file));
  }
  return normalizeCssModuleFiles(files, projectRoot);
}

export function collectCssModulesForSources(vite, sources, projectRoot) {
  const modules = new Set();
  const cssFiles = new Set();
  const pending = [];
  for (const source of sources) {
    const id = path.join(projectRoot, ...source.split('/'));
    const module = vite.moduleGraph.getModuleById(id);
    if (!module) throw new Error(`Vite module graph is missing route/layout source ${source}.`);
    pending.push(module);
  }

  while (pending.length > 0) {
    const module = pending.pop();
    if (modules.has(module)) continue;
    modules.add(module);
    const file = path.resolve(module.id.split('?')[0]);
    if (file.endsWith('.module.css')) cssFiles.add(file);
    for (const dependency of module.importedModules) pending.push(dependency);
  }
  return normalizeCssModuleFiles(cssFiles, projectRoot);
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

export async function readStylesheets(outputDirectory, globalSource = 'src/app/site.css', baseUrl = '/') {
  const manifestPath = path.join(outputDirectory, '.vite', 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const entry = manifest[globalSource];
  if (!entry?.file || !entry.file.endsWith('.css')) {
    throw new Error(`Vite manifest does not contain the built CSS entry ${globalSource}.`);
  }
  const publicUrl = (file) => `${baseUrl}${file.split(path.sep).join('/')}`;
  const global = new Set([publicUrl(entry.file)]);
  for (const file of entry.css ?? []) global.add(publicUrl(file));
  const modules = new Map();
  for (const [key, item] of Object.entries(manifest)) {
    if (!key.endsWith('.module.css')) continue;
    const outputFiles = (item.css ?? []).map(publicUrl);
    modules.set(item.src ?? key, outputFiles);
  }
  return {
    global: [...global],
    modules,
  };
}
