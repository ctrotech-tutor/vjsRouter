import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.ts';

const configFilename = 'vjsrouter.config.json';
const defaults = {
  pagesDirectory: 'src/pages',
  publicDirectory: 'public',
  outputDirectory: 'dist',
  basePath: '/',
} as const;
const settingNames = Object.keys(defaults) as (keyof typeof defaults)[];

export interface ProjectConfig {
  readonly pagesDirectory: string;
  readonly publicDirectory: string;
  readonly outputDirectory: string;
  readonly basePath: string;
}

export interface ResolvedProjectConfig extends ProjectConfig {
  readonly pagesPath: string;
  readonly publicPath: string;
  readonly outputPath: string;
  readonly configPath: string;
}

function configError(message: string, setting?: string): UserError {
  return new UserError(`${configFilename}: ${message}`, {
    code: 'INVALID_PROJECT_CONFIG',
    context: { configFile: configFilename, ...(setting ? { setting } : {}) },
  });
}

function normalizeBasePath(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw configError('"basePath" must be "/" or a lower-case URL path such as "/docs/".', 'basePath');
  }
  if (value === '/') return value;
  if (!value.startsWith('/') || value.startsWith('//') || /[\\\\?#%]/.test(value)) {
    throw configError('"basePath" must start with one slash and must not contain backslashes, query strings, fragments, or escapes.', 'basePath');
  }
  const withoutTrailingSlash = value.endsWith('/') ? value.slice(0, -1) : value;
  const segments = withoutTrailingSlash.slice(1).split('/');
  if (segments.length === 0 || segments.some((segment) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(segment))) {
    throw configError('"basePath" segments must use lower-case ASCII letters and digits separated by single hyphens.', 'basePath');
  }
  return `/${segments.join('/')}/`;
}

function normalizeSetting(value: unknown, name: keyof ProjectConfig): string {
  if (name === 'basePath') return normalizeBasePath(value);
  if (typeof value !== 'string' || value.trim() === '') {
    throw configError(`"${name}" must be a non-empty relative directory path.`, name);
  }
  if (path.isAbsolute(value) || path.win32.isAbsolute(value) || /^[a-z]:/i.test(value)) {
    throw configError(`"${name}" must be relative to the project directory.`, name);
  }

  const parts = value.split(/[\\/]+/).filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.includes('..')) {
    throw configError(`"${name}" must name a directory inside the project and cannot contain "..".`, name);
  }
  return parts.join('/');
}

function isSameOrInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function assertNoSymlinkComponents(root: string, target: string, setting: keyof ProjectConfig): Promise<void> {
  const relative = path.relative(root, target);
  let current = root;
  const segments = relative.split(path.sep).filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw configError(`"${setting}" cannot pass through symbolic link ${path.relative(root, current)}.`, setting);
      }
      if (index < segments.length - 1 && !info.isDirectory()) {
        throw configError(`"${setting}" cannot continue through non-directory ${path.relative(root, current)}.`, setting);
      }
      if (index === segments.length - 1 && !info.isDirectory()) {
        throw configError(`"${setting}" must point to a directory, but ${path.relative(root, current)} is a file.`, setting);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      if (error instanceof UserError) throw error;
      const relativePath = path.relative(root, current);
      throw new UserError(`Could not inspect the "${setting}" directory path ${relativePath}: ${error instanceof Error ? error.message : String(error)}.`, {
        cause: error,
        code: 'PROJECT_READ_FAILED',
        context: { path: relativePath, setting, role: 'directory-validation' },
      });
    }
  }
}

async function validateDirectories(root: string, settings: ProjectConfig): Promise<ResolvedProjectConfig> {
  const configPath = path.join(root, configFilename);
  const pagesPath = path.resolve(root, settings.pagesDirectory);
  const publicPath = path.resolve(root, settings.publicDirectory);
  const outputPath = path.resolve(root, settings.outputDirectory);
  const directories = [
    ['pagesDirectory', pagesPath],
    ['publicDirectory', publicPath],
    ['outputDirectory', outputPath],
  ] as const;
  const protectedPaths = [configPath, path.join(root, '.git'), path.join(root, 'node_modules')];

  for (const [name, directory] of directories) {
    if (protectedPaths.some((protectedPath) =>
      isSameOrInside(directory, protectedPath) || isSameOrInside(protectedPath, directory))) {
      throw configError(`"${name}" cannot overlap the config file, .git, or node_modules.`, name);
    }
  }

  for (let left = 0; left < directories.length; left++) {
    const [leftName, leftPath] = directories[left]!;
    for (let right = left + 1; right < directories.length; right++) {
      const [rightName, rightPath] = directories[right]!;
      if (isSameOrInside(leftPath, rightPath) || isSameOrInside(rightPath, leftPath)) {
        throw configError(`"${leftName}" and "${rightName}" must not overlap; received "${settings[leftName]}" and "${settings[rightName]}".`, `${leftName},${rightName}`);
      }
    }
  }

  await Promise.all([
    assertNoSymlinkComponents(root, pagesPath, 'pagesDirectory'),
    assertNoSymlinkComponents(root, publicPath, 'publicDirectory'),
    assertNoSymlinkComponents(root, outputPath, 'outputDirectory'),
  ]);
  return { ...settings, pagesPath, publicPath, outputPath, configPath };
}

export async function loadProjectConfig(projectDirectory: string): Promise<ResolvedProjectConfig> {
  const root = path.resolve(projectDirectory);
  const configPath = path.join(root, configFilename);
  let source: string;
  try {
    source = await readFile(configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return validateDirectories(root, defaults);
    }
    throw new UserError(`Could not read ${configFilename}: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'PROJECT_READ_FAILED',
      context: { source: configFilename, role: 'config' },
    });
  }

  let parsed: unknown;
  try {
    const json = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
    parsed = JSON.parse(json);
  } catch (error) {
    throw new UserError(`Could not parse ${configFilename}: ${error instanceof Error ? error.message : String(error)}.`, { cause: error, code: 'INVALID_PROJECT_CONFIG', context: { configFile: configFilename } });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw configError('expected a JSON object with directory settings.');
  }

  const input = parsed as Record<string, unknown>;
  for (const name of Object.keys(input)) {
    if (!settingNames.includes(name as keyof ProjectConfig)) throw configError(`unknown setting "${name}".`, name);
  }
  const readSetting = (name: keyof ProjectConfig): string =>
    normalizeSetting(name in input ? input[name] : defaults[name], name);
  const settings: ProjectConfig = {
    pagesDirectory: readSetting('pagesDirectory'),
    publicDirectory: readSetting('publicDirectory'),
    outputDirectory: readSetting('outputDirectory'),
    basePath: readSetting('basePath'),
  };

  return validateDirectories(root, settings);
}
