import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
const websiteRoot = path.dirname(scriptsDirectory);
const repositoryRoot = path.dirname(websiteRoot);
const docsRoot = path.join(repositoryRoot, 'docs');
const manifest = JSON.parse(await readFile(path.join(repositoryRoot, 'package.json'), 'utf8'));
const version = manifest.version;

async function markdownFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await markdownFiles(absolute));
    else if (entry.isFile() && entry.name.endsWith('.md')) files.push(absolute);
  }
  return files;
}

const files = [
  path.join(repositoryRoot, 'README.md'),
  ...(await markdownFiles(docsRoot)).filter((file) => path.relative(docsRoot, file) !== path.join('design', 'project-status.md')),
].sort();

for (const file of files) {
  const relativeFile = path.relative(repositoryRoot, file);
  const content = await readFile(file, 'utf8');
  const releaseClaims = [...content.matchAll(/(?:current release|current npm release|vjsrouter@)([^\s`*]*)/gi)]
    .map((match) => match[1])
    .filter((value) => /^\d+\.\d+\.\d+$/.test(value));
  for (const claimed of releaseClaims) {
    if (claimed !== version) {
      throw new Error(`${relativeFile} claims current release ${claimed}; package.json is ${version}.`);
    }
  }

  if (relativeFile === path.join('docs', 'getting-started.md') || relativeFile === path.join('docs', 'cli-reference.md')) {
    const pinnedInitializer = content.match(/npx\s+vjsrouter@(\d+\.\d+\.\d+)\s+init/);
    if (pinnedInitializer) {
      throw new Error(`${relativeFile} pins an initializer example to ${pinnedInitializer[1]}; use @latest.`);
    }
  }
}

console.log(`Release claims across ${files.length} maintained guides match vjsrouter@${version}.`);
