import { spawn } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { UserError } from './errors.ts';

const templateFiles = [
  { source: 'gitignore', destination: '.gitignore' },
  { source: 'README.md', destination: 'README.md' },
  { source: 'public/assets/logo.svg', destination: 'public/assets/logo.svg' },
  { source: 'public/assets/site.css', destination: 'public/assets/site.css' },
  { source: 'src/pages/_layout.html', destination: 'src/pages/_layout.html' },
  { source: 'src/pages/404.html', destination: 'src/pages/404.html' },
  { source: 'src/pages/about/index.html', destination: 'src/pages/about/index.html' },
  { source: 'src/pages/index.html', destination: 'src/pages/index.html' },
] as const;

export const initHelp = `Usage: vjsrouter init [directory] [options]

Create a ready-to-run, plain HTML starter site.

Options:
  --no-install   Create the project without running npm install
  -h, --help     Show this message

Examples:
  npx vjsrouter@latest init my-site
  npx vjsrouter@latest init .
  npx vjsrouter@latest init my-site --no-install
`;

interface InitArguments {
  readonly directory: string;
  readonly install: boolean;
  readonly help: boolean;
}

function initUsageError(message: string, context: Readonly<Record<string, string>> = {}): UserError {
  return new UserError(`${message}\n\n${initHelp}`, { code: 'CLI_USAGE', context });
}

function parseArguments(args: readonly string[]): InitArguments {
  let directory: string | undefined;
  let install = true;
  let help = false;
  let positionalOnly = false;

  for (const argument of args) {
    if (!positionalOnly && argument === '--') {
      positionalOnly = true;
      continue;
    }
    if (!positionalOnly && (argument === '--help' || argument === '-h')) {
      help = true;
      continue;
    }
    if (!positionalOnly && argument === '--no-install') {
      install = false;
      continue;
    }
    if (!positionalOnly && argument.startsWith('-')) {
      throw initUsageError(`Unknown init option: ${argument}.`, { option: argument });
    }
    if (directory !== undefined) {
      throw initUsageError('init accepts at most one directory.', { argument });
    }
    directory = argument;
  }

  return { directory: directory ?? '.', install, help };
}

function packageSlug(directoryName: string): string {
  const slug = directoryName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 214)
    .replace(/-+$/g, '');

  if (!slug || slug === 'node_modules' || slug === 'favicon-ico' || slug === 'vjsrouter') {
    return slug === 'vjsrouter' ? 'vjsrouter-site' : 'my-vjsrouter-site';
  }
  return slug;
}

function displayName(directoryName: string): string {
  const words = directoryName
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .split(/[\s_-]+/)
    .filter(Boolean);
  if (words.length === 0) return 'My Site';
  return words.map((word) => `${word.charAt(0).toLocaleUpperCase('en-US')}${word.slice(1)}`).join(' ');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function readToolVersion(): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  } catch (error) {
    throw new UserError(`Could not read the vjsRouter package version: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'CLI_VERSION',
      context: { source: 'package.json', operation: 'read' },
    });
  }
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed) || typeof parsed.version !== 'string') {
    throw new UserError('Could not determine the vjsRouter package version from package.json.', {
      code: 'CLI_VERSION',
      context: { source: 'package.json', operation: 'validate' },
    });
  }
  return parsed.version;
}

async function prepareTarget(targetDirectory: string): Promise<boolean> {
  let existing;
  try {
    existing = await lstat(targetDirectory);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return false;
    throw new UserError(`Could not inspect the target directory: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'inspect' },
    });
  }

  if (existing.isSymbolicLink()) {
    throw new UserError(`The target "${targetDirectory}" is a symbolic link. Choose its real directory path instead.`, {
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'inspect' },
    });
  }
  if (!existing.isDirectory()) {
    throw new UserError(`The target "${targetDirectory}" exists and is not a directory. Choose a directory path.`, {
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'inspect' },
    });
  }

  let entries: string[];
  try {
    entries = await readdir(targetDirectory);
  } catch (error) {
    throw new UserError(`Could not read the target directory: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'read-directory' },
    });
  }
  const unexpectedEntries = entries.filter((entry) => entry !== '.git');
  if (unexpectedEntries.length > 0) {
    throw new UserError(
      `The target directory is not empty (found ${unexpectedEntries.slice(0, 3).join(', ')}${unexpectedEntries.length > 3 ? ', …' : ''}). vjsRouter will not overwrite files. Choose a new or empty directory.`,
      { code: 'CLI_INIT', context: { target: targetDirectory, operation: 'validate-empty' } },
    );
  }
  return true;
}

async function installDependencies(targetDirectory: string): Promise<void> {
  const npmExecPath = process.env.npm_execpath;
  const command = npmExecPath
    ? process.execPath
    : process.platform === 'win32'
      ? 'npm.cmd'
      : 'npm';
  const commandArgs = npmExecPath ? [npmExecPath, 'install'] : ['install'];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: targetDirectory,
      stdio: 'inherit',
      windowsHide: true,
      shell: !npmExecPath && process.platform === 'win32',
    });
    child.once('error', (error) => {
      reject(new UserError(`Could not start npm install: ${error.message}. Your project files are in place; run npm install from the project directory.`, {
        cause: error,
        code: 'CLI_INIT',
        context: { target: targetDirectory, operation: 'install' },
      }));
    });
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      const status = signal ? `signal ${signal}` : `exit code ${code ?? 'unknown'}`;
      reject(new UserError(`npm install failed (${status}). Your project files are in place; run npm install from the project directory to retry.`, {
        code: 'CLI_INIT',
        context: { target: targetDirectory, operation: 'install', status },
      }));
    });
  });
}

export async function runInit(rawArguments: readonly string[]): Promise<void> {
  const options = parseArguments(rawArguments);
  if (options.help) {
    process.stdout.write(initHelp);
    return;
  }

  const targetDirectory = path.resolve(process.cwd(), options.directory);
  if (targetDirectory === path.parse(targetDirectory).root) {
    throw new UserError('vjsRouter cannot scaffold directly into a filesystem root. Choose a project directory.', {
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'validate-target' },
    });
  }
  const directoryExists = await prepareTarget(targetDirectory);
  const baseName = path.basename(targetDirectory);
  const projectTitle = displayName(baseName);
  const htmlProjectTitle = escapeHtml(projectTitle);
  const packageName = packageSlug(baseName);
  const packageVersion = await readToolVersion();

  let templateContent: string[];
  try {
    templateContent = await Promise.all(templateFiles.map(({ source }) =>
      readFile(new URL(`../templates/starter/${source}`, import.meta.url), 'utf8'),
    ));
  } catch (error) {
    throw new UserError(`Could not load the built-in starter template: ${error instanceof Error ? error.message : String(error)}.`, {
      cause: error,
      code: 'CLI_INIT',
      context: { operation: 'read-template' },
    });
  }

  const generatedFiles = new Map<string, string>();
  for (const [index, templateFile] of templateFiles.entries()) {
    const content = templateContent[index];
    if (content === undefined) {
      throw new UserError(`The starter template is missing ${templateFile.source}.`, {
        code: 'CLI_INIT',
        context: { template: templateFile.source, operation: 'validate-template' },
      });
    }
    generatedFiles.set(templateFile.destination, content
      .replaceAll('{{PROJECT_NAME}}', projectTitle)
      .replaceAll('{{PROJECT_NAME_HTML}}', htmlProjectTitle));
  }

  generatedFiles.set('package.json', `${JSON.stringify({
    name: packageName,
    version: '0.1.0',
    private: true,
    type: 'module',
    engines: { node: '>=22.18.0' },
    scripts: {
      check: 'vjsrouter check',
      dev: 'vjsrouter dev',
      build: 'vjsrouter build',
    },
    devDependencies: {
      vjsrouter: `^${packageVersion}`,
    },
  }, null, 2)}\n`);

  const relativeDirectories = new Set<string>();
  for (const relativeFile of generatedFiles.keys()) {
    let parent = path.posix.dirname(relativeFile);
    while (parent !== '.') {
      relativeDirectories.add(parent);
      parent = path.posix.dirname(parent);
    }
  }

  try {
    if (!directoryExists) await mkdir(targetDirectory, { recursive: true });
    for (const relativeDirectory of [...relativeDirectories].sort()) {
      await mkdir(path.join(targetDirectory, ...relativeDirectory.split('/')), { recursive: true });
    }
    for (const [relativeFile, content] of generatedFiles) {
      await writeFile(path.join(targetDirectory, ...relativeFile.split('/')), content, { encoding: 'utf8', flag: 'wx' });
    }
  } catch (error) {
    throw new UserError(`Could not create the starter files: ${error instanceof Error ? error.message : String(error)}. No existing file was intentionally overwritten.`, {
      cause: error,
      code: 'CLI_INIT',
      context: { target: targetDirectory, operation: 'write-files' },
    });
  }

  console.log(`Created ${projectTitle} at ${targetDirectory}.`);
  if (options.install) {
    console.log('Installing vjsRouter and project dependencies…');
    await installDependencies(targetDirectory);
    console.log('Dependencies installed.');
  } else {
    console.log('Skipped dependency installation (--no-install). Run npm install before starting the site.');
  }

  console.log('');
  if (targetDirectory !== process.cwd()) {
    console.log(`Next, open a terminal in ${targetDirectory} and run:`);
  } else {
    console.log('Next, run:');
  }
  console.log('  npm run dev');
  console.log('  npm run check');
  console.log('  npm run build');
}
