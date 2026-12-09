import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function readStylesheets(outputDirectory) {
  const manifestPath = path.join(outputDirectory, '.vite', 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const entry = manifest['src/app/site.css'];
  if (!entry?.file || !entry.file.endsWith('.css')) {
    throw new Error('Vite manifest does not contain the built CSS entry src/app/site.css.');
  }
  return [`/${entry.file.split(path.sep).join('/')}`];
}
