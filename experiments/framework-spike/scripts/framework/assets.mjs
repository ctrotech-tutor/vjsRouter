import { readFile, readdir } from 'node:fs/promises';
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
  return [`/${entry.file.split(path.sep).join('/')}`];
}
