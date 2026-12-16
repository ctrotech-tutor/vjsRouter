#!/usr/bin/env node
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { buildSite, checkSite } from './build/build.ts';
import { runBuildRecovery } from './build/recover.ts';
import { startDevServer } from './dev-server/server.ts';
import { startSiteWatcher } from './dev-server/watch.ts';
import { UserError } from './errors.ts';
import { runInit } from './init.ts';

const help = `Usage: vjsrouter <command> [arguments]

Commands:
  init [directory]  Create a ready-to-run HTML starter site
  dev               Check the project and start the local server
  build             Write a static site to dist/
  check             Validate routes and page composition
  recover           Inspect or safely recover an interrupted build
  help              Show this message

Options:
  -h, --help      Show this message
  -v, --version   Show the package version

Create a project with:
  npx vjsrouter@latest init my-site
`;

function cliUsageError(message: string, context: Readonly<Record<string, string>>): UserError {
  return new UserError(`${message}\n\n${help}`, { code: 'CLI_USAGE', context });
}

function readPort(): number {
  const value = process.env.PORT ?? '3000';
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new UserError(`PORT must be an integer from 0 to 65535; received "${value}".`, {
      code: 'INVALID_PORT',
      context: { setting: 'PORT', received: value },
    });
  }
  return port;
}

async function runDev(projectRoot: string): Promise<void> {
  const host = process.env.VJS_HOST ?? '127.0.0.1';
  const port = readPort();
  const site = await startSiteWatcher(projectRoot, {
    onUpdate: (state) => {
      if (state.error) console.error(`[dev] Update rejected: ${state.error}`);
      else console.log('[dev] Project updated.');
    },
    onError: (message) => console.error(`[dev] ${message}`),
  });

  let server: Server;
  try {
    server = await startDevServer(site.state, { host, port });
  } catch (error) {
    site.close();
    throw error;
  }

  const address = server.address();
  const listeningPort = typeof address === 'object' && address ? address.port : port;
  const displayHost = host === '0.0.0.0' ? 'localhost' : host;
  console.log(`Local site: http://${displayHost}:${listeningPort}/`);
  const pagesDirectory = `${path.relative(projectRoot, site.state.manifest.pagesDirectory)}${path.sep}`;
  const publicDirectory = `${path.relative(projectRoot, site.state.manifest.publicDirectory)}${path.sep}`;
  console.log(`Watching ${pagesDirectory} and ${publicDirectory}. The browser will reload after changes.`);

  try {
    await new Promise<void>((resolve, reject) => {
      const stop = (): void => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } finally {
    site.close();
  }
}

async function main(): Promise<void> {
  const [command, ...extra] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(help);
    return;
  }
  if (command === '--version' || command === '-v' || command === 'version') {
    if (extra.length > 0) throw cliUsageError(`Unexpected argument: ${extra[0]}.`, { argument: extra[0] ?? '' });
    let packageManifest: unknown;
    try {
      packageManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    } catch (error) {
      throw new UserError(`Could not read the package version: ${error instanceof Error ? error.message : String(error)}.`, {
        cause: error,
        code: 'CLI_VERSION',
        context: { source: 'package.json', operation: 'read' },
      });
    }
    if (typeof packageManifest !== 'object' || packageManifest === null ||
      !('version' in packageManifest) || typeof packageManifest.version !== 'string') {
      throw new UserError('Could not determine the package version from package.json.', {
        code: 'CLI_VERSION',
        context: { source: 'package.json', operation: 'validate' },
      });
    }
    console.log(`vjsrouter ${packageManifest.version}`);
    return;
  }
  if (command === 'init') {
    await runInit(extra);
    return;
  }

  const projectRoot = path.resolve(process.cwd());
  if (command === 'recover') {
    await runBuildRecovery(extra, projectRoot);
    return;
  }
  if (extra.length > 0) throw cliUsageError(`Unexpected argument: ${extra[0]}.`, { argument: extra[0] ?? '' });

  if (command === 'check') {
    const manifest = await checkSite(projectRoot);
    console.log(`Checked ${manifest.routes.length} routes and ${manifest.assets.length} public files.`);
    return;
  }
  if (command === 'build') {
    const result = await buildSite(projectRoot);
    console.log(`Built ${result.manifest.routes.length} routes and ${result.manifest.assets.length} public files in ${result.outputDirectory}.`);
    return;
  }
  if (command === 'dev') {
    await runDev(projectRoot);
    return;
  }

  throw cliUsageError(`Unknown command: ${command}.`, { command });
}

main().catch((error: unknown) => {
  if (error instanceof UserError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
  process.exitCode = 1;
});
