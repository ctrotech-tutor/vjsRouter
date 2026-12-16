import { constants, type Stats } from 'node:fs';
import { lstat, open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

function sameObject(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino &&
    left.isDirectory() === right.isDirectory() && left.isFile() === right.isFile();
}

function sameFile(left: Stats, right: Stats): boolean {
  return sameObject(left, right) && left.size === right.size &&
    left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

interface PathSnapshot {
  readonly directories: readonly Stats[];
  readonly file: Stats;
}

async function inspectRegularFile(root: string, relativePath: string): Promise<PathSnapshot> {
  if (!relativePath || path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath) ||
      relativePath.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`Expected a safe project-relative file path, received ${JSON.stringify(relativePath)}.`);
  }

  const directories: Stats[] = [];
  let current = path.resolve(root);
  const rootInfo = await lstat(current);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error(`Project source directory is no longer a regular directory: ${current}`);
  }
  directories.push(rootInfo);

  const segments = relativePath.split('/');
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`Project source path is no longer a regular directory: ${current}`);
    }
    directories.push(info);
  }

  current = path.join(current, segments.at(-1)!);
  const file = await lstat(current);
  if (file.isSymbolicLink() || !file.isFile()) {
    throw new Error(`Project source is no longer a regular file: ${current}`);
  }
  return { directories, file };
}

/**
 * Open a discovered project file without following a final-component symlink.
 * Rechecking path components and comparing the opened handle with lstat results
 * also rejects symlinks and ordinary replacements during the open sequence.
 */
export async function openProjectFile(root: string, relativePath: string): Promise<FileHandle> {
  const before = await inspectRegularFile(root, relativePath);
  const target = path.join(path.resolve(root), ...relativePath.split('/'));
  const noFollow = constants.O_NOFOLLOW ?? 0;
  let file: FileHandle | undefined;
  try {
    file = await open(target, constants.O_RDONLY | noFollow);
    const opened = await file.stat();
    const after = await inspectRegularFile(root, relativePath);
    if (!opened.isFile() || !sameFile(before.file, opened) || !sameFile(opened, after.file) ||
        before.directories.length !== after.directories.length ||
        before.directories.some((directory, index) => !sameObject(directory, after.directories[index]!))) {
      throw new Error(`Project source changed while opening: ${target}.`);
    }
    return file;
  } catch (error) {
    if (file) await file.close().catch(() => {});
    throw error;
  }
}

export async function readProjectFile(root: string, relativePath: string): Promise<string> {
  const file = await openProjectFile(root, relativePath);
  try {
    return await file.readFile('utf8');
  } finally {
    await file.close();
  }
}
