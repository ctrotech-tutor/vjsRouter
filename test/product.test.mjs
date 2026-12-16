import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import fsPromises from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createConnection } from 'node:net';
import fs from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { lstat, mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSite, checkSite } from '../lib/build/build.js';
import { composeLayout } from '../lib/html/compose.js';
import { renderNotFound, renderSourcePage } from '../lib/html/render.js';
import { UserError } from '../lib/errors.js';
import { rewriteCssUrls, rewriteHtmlUrls } from '../lib/html/urls.js';
import { discoverSite } from '../lib/routes/discover.js';
import { normalizeRequestPath, resolveRoute } from '../lib/routes/resolve.js';
import { startDevServer } from '../lib/dev-server/server.js';
import { DevSiteState, startSiteWatcher } from '../lib/dev-server/watch.js';

const packageManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const layout = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Site shell</title>
  <!-- vjs:head -->
</head>
<body>
  <header>Shared header</header>
  <main><!-- vjs:content --></main>
</body>
</html>`;

const page = (title, content) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${title}">
</head>
<body>${content}</body>
</html>`;

async function makeProject(t, { withLayout = true, customNotFound = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-project-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pages = path.join(root, 'src', 'pages');
  await mkdir(path.join(pages, 'about'), { recursive: true });
  await mkdir(path.join(root, 'public', 'assets'), { recursive: true });
  await writeFile(path.join(pages, 'index.html'), page('Home', '<h1>Home page</h1>'));
  await writeFile(path.join(pages, 'about', 'index.html'), page('About', '<h1>About page</h1>'));
  if (withLayout) await writeFile(path.join(pages, '_layout.html'), layout);
  if (customNotFound) await writeFile(path.join(pages, '404.html'), page('Not found', '<h1>Custom not found</h1>'));
  await writeFile(path.join(root, 'public', 'assets', 'site.css'), 'body { color: #123; }');
  return root;
}

const renameFailureHook = fileURLToPath(new URL('./fixtures/inject-rename-failures.mjs', import.meta.url));
const watcherFailureHook = fileURLToPath(new URL('./fixtures/inject-watch-startup-failures.mjs', import.meta.url));
const watcherRetryHarness = fileURLToPath(new URL('./fixtures/watch-retry-harness.mjs', import.meta.url));
const cliEntry = fileURLToPath(new URL('../lib/cli.js', import.meta.url));

function canonicalTestPath(target) {
  const resolved = path.resolve(target);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return path.join(fs.realpathSync.native(path.dirname(resolved)), path.basename(resolved));
  }
}

function recoveryMetadataPath(target) {
  return process.platform === 'win32' ? path.resolve(target) : canonicalTestPath(target);
}

function runCli(root, args, environment = {}) {
  return spawnSync(process.execPath, [cliEntry, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
    env: { ...process.env, ...environment },
  });
}

function runBuildWithInjectedFsFailure(root, {
  promotion = false,
  rollback = false,
  backupMove = false,
  backupCleanup = false,
  crashAfterBackupMove = false,
  crashAfterPromotion = false,
  failRecoveryMetadata = false,
} = {}) {
  return spawnSync(process.execPath, ['--import', pathToFileURL(renameFailureHook).href, cliEntry, 'build'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      VJSROUTER_TEST_RENAME_FAILURE_OUTPUT: path.join(root, 'dist'),
      VJSROUTER_TEST_FAIL_PROMOTION: promotion ? '1' : '0',
      VJSROUTER_TEST_FAIL_ROLLBACK: rollback ? '1' : '0',
      VJSROUTER_TEST_FAIL_BACKUP_MOVE: backupMove ? '1' : '0',
      VJSROUTER_TEST_FAIL_BACKUP_CLEANUP: backupCleanup ? '1' : '0',
      VJSROUTER_TEST_CRASH_AFTER_BACKUP_MOVE: crashAfterBackupMove ? '1' : '0',
      VJSROUTER_TEST_CRASH_AFTER_PROMOTION: crashAfterPromotion ? '1' : '0',
      VJSROUTER_TEST_FAIL_RECOVERY_METADATA: failRecoveryMetadata ? '1' : '0',
    },
  });
}

function startWatcherTestHarness(root, environment) {
  const child = spawn(process.execPath, ['--import', pathToFileURL(watcherFailureHook).href, watcherRetryHarness], {
    cwd: root,
    env: { ...process.env, ...environment },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const output = { stdout: '', stderr: '' };
  let exited = false;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output.stdout += chunk; });
  child.stderr.on('data', (chunk) => { output.stderr += chunk; });
  child.once('exit', () => { exited = true; });

  const waitForOutput = (text) => {
    if (output.stdout.includes(text)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let timeout;
      const cleanup = () => {
        clearTimeout(timeout);
        child.stdout.off('data', inspect);
        child.off('exit', onExit);
      };
      const inspect = () => {
        if (output.stdout.includes(text)) {
          cleanup();
          resolve();
        }
      };
      const onExit = (code, signal) => {
        cleanup();
        reject(new Error(
          `Watcher retry harness exited before ${JSON.stringify(text)} (code ${code}, signal ${signal}). stdout=${output.stdout} stderr=${output.stderr}`,
        ));
      };
      timeout = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for ${JSON.stringify(text)}. stdout=${output.stdout} stderr=${output.stderr}`));
      }, 5000);
      child.stdout.on('data', inspect);
      child.once('exit', onExit);
    });
  };
  const stop = async () => {
    if (exited) return;
    await new Promise((resolve) => {
      const timeout = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timeout);
        resolve();
      });
      child.stdin.write('STOP\n');
    });
  };

  return { child, output, waitForOutput, stop };
}

test('internal diagnostics contract documents every classified UserError code', async () => {
  const [source, contract] = await Promise.all([
    readFile(new URL('../src/errors.ts', import.meta.url), 'utf8'),
    readFile(new URL('../engineering/diagnostics-contract.md', import.meta.url), 'utf8'),
  ]);
  const codes = [...source.matchAll(/^\s*\|\s*'([A-Z_]+)'/gm)].map((match) => match[1]);
  assert.ok(codes.length > 0);
  for (const code of codes) assert.ok(contract.includes(`\`${code}\``), `diagnostics contract is missing ${code}`);
});

test('CLI help, version, and usage failures keep exit codes and output channels predictable', async (t) => {
  const root = await makeProject(t);
  const helpResult = runCli(root, ['--help']);
  assert.ifError(helpResult.error);
  assert.equal(helpResult.status, 0, helpResult.stderr);
  assert.match(helpResult.stdout, /Usage: vjsrouter <command>/);
  assert.equal(helpResult.stderr, '');

  const versionResult = runCli(root, ['--version']);
  assert.ifError(versionResult.error);
  assert.equal(versionResult.status, 0, versionResult.stderr);
  assert.equal(versionResult.stdout, `vjsrouter ${packageManifest.version}\n`);
  assert.equal(versionResult.stderr, '');

  const unknownCommand = runCli(root, ['unknown-command']);
  assert.ifError(unknownCommand.error);
  assert.equal(unknownCommand.status, 1);
  assert.equal(unknownCommand.stdout, '');
  assert.match(unknownCommand.stderr, /Unknown command: unknown-command/);
  assert.doesNotMatch(unknownCommand.stderr, /UserError|at main/);
});

test('CLI reports project failures on stderr and validates PORT before starting watchers', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await writeFile(configPath, '{ invalid json');
  const invalidConfig = runCli(root, ['check']);
  assert.ifError(invalidConfig.error);
  assert.equal(invalidConfig.status, 1);
  assert.equal(invalidConfig.stdout, '');
  assert.ok(invalidConfig.stderr.includes('Could not parse vjsrouter.config.json'));

  await rm(configPath);
  const homePath = path.join(root, 'src', 'pages', 'index.html');
  await writeFile(homePath, '<h1>Only a fragment</h1>');
  const invalidBuild = runCli(root, ['build']);
  assert.ifError(invalidBuild.error);
  assert.equal(invalidBuild.status, 1);
  assert.equal(invalidBuild.stdout, '');
  assert.ok(invalidBuild.stderr.includes('Could not compose index.html with _layout.html'));
  await assert.rejects(lstat(path.join(root, 'dist')), { code: 'ENOENT' });

  await writeFile(homePath, page('Home', '<h1>Home page</h1>'));
  const invalidPort = runCli(root, ['dev'], { PORT: 'not-a-port' });
  assert.ifError(invalidPort.error);
  assert.equal(invalidPort.status, 1);
  assert.equal(invalidPort.stdout, '');
  assert.match(invalidPort.stderr, /PORT must be an integer from 0 to 65535/);
});

test('logs structured project-read diagnostics for unavailable page and asset sources', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const pagePath = path.join(root, 'src', 'pages', 'index.html');
  const assetPath = path.join(root, 'public', 'assets', 'site.css');
  const originalOpen = fsPromises.open;
  const logLines = [];
  const originalConsoleError = console.error;
  console.error = (...parts) => logLines.push(parts.map(String).join(' '));

  try {
    const pageReadFailure = Object.assign(new Error('Injected page read denial'), { code: 'EACCES' });
    fsPromises.open = async (target, ...args) => {
      if (path.resolve(target) === pagePath) throw pageReadFailure;
      return originalOpen(target, ...args);
    };
    syncBuiltinESMExports();
    const pageResponse = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(pageResponse.status, 500);
    assert.match(await pageResponse.text(), /Page could not be rendered/);
    assert.ok(logLines.some((line) => line.includes('PROJECT_READ_FAILED') &&
      line.includes('Could not read page index.html') && line.includes('"role":"page"') &&
      line.includes('EACCES: Injected page read denial')));

    logLines.length = 0;
    const assetReadFailure = Object.assign(new Error('Injected asset open denial'), { code: 'EACCES' });
    fsPromises.open = async (target, ...args) => {
      if (path.resolve(target) === assetPath) throw assetReadFailure;
      return originalOpen(target, ...args);
    };
    syncBuiltinESMExports();
    const assetResponse = await fetch(`http://127.0.0.1:${address.port}/assets/site.css`);
    assert.equal(assetResponse.status, 500);
    assert.equal(await assetResponse.text(), 'Internal server error');
    assert.ok(logLines.some((line) => line.includes('PROJECT_READ_FAILED') &&
      line.includes('Could not read public asset assets/site.css during open') &&
      line.includes('"role":"public-asset"') && line.includes('EACCES: Injected asset open denial')));
    assert.ok(logLines.every((line) => !line.includes('at handleRequest')),
      'expected project read failures are concise rather than raw stack traces');

    logLines.length = 0;
    const cssRoot = await makeProject(t);
    await writeFile(path.join(cssRoot, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/docs/' }));
    const cssState = new DevSiteState(await checkSite(cssRoot));
    const cssServer = await startDevServer(cssState, { host: '127.0.0.1', port: 0 });
    t.after(() => new Promise((resolve, reject) => cssServer.close((error) => error ? reject(error) : resolve())));
    const cssAddress = cssServer.address();
    assert.ok(cssAddress && typeof cssAddress === 'object');
    const cssPath = path.join(cssRoot, 'public', 'assets', 'site.css');
    const cssReadFailure = Object.assign(new Error('Injected transformed CSS read denial'), { code: 'EACCES' });
    fsPromises.open = async (target, ...args) => {
      if (path.resolve(target) === cssPath) throw cssReadFailure;
      return originalOpen(target, ...args);
    };
    syncBuiltinESMExports();
    const cssResponse = await fetch(`http://127.0.0.1:${cssAddress.port}/docs/assets/site.css`);
    assert.equal(cssResponse.status, 500);
    assert.ok(logLines.some((line) => line.includes('PROJECT_READ_FAILED') &&
      line.includes('Could not read public asset assets/site.css during read-css') &&
      line.includes('"operation":"read-css"') && line.includes('EACCES: Injected transformed CSS read denial')));

    logLines.length = 0;
    fsPromises.open = originalOpen;
    syncBuiltinESMExports();
    await writeFile(path.join(cssRoot, 'src', 'pages', 'index.html'), '<h1>Broken page</h1>');
    const invalidPageResponse = await fetch(`http://127.0.0.1:${cssAddress.port}/docs/`);
    assert.equal(invalidPageResponse.status, 500);
    assert.match(await invalidPageResponse.text(), /Page could not be rendered/);
    assert.ok(logLines.some((line) => line.includes('LAYOUT_COMPOSITION') &&
      line.includes('Could not compose index.html with _layout.html') &&
      line.includes('INVALID_HTML: Page must be a complete HTML document')), logLines.join('\n'));
  } finally {
    fsPromises.open = originalOpen;
    console.error = originalConsoleError;
    syncBuiltinESMExports();
  }
});

test('reports development-server listen failures as concise structured CLI errors', async (t) => {
  const root = await makeProject(t);
  const occupied = createHttpServer();
  await new Promise((resolve, reject) => {
    occupied.once('error', reject);
    occupied.listen(0, '127.0.0.1', resolve);
  });
  const address = occupied.address();
  assert.ok(address && typeof address === 'object');
  try {
    const error = await startDevServer(new DevSiteState(await discoverSite(root)), {
      host: '127.0.0.1', port: address.port,
    }).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not start the development server at 127\.0\.0\.1:/);
    assert.match(error.message, /EADDRINUSE/);
    assert.equal(error.code, 'DEV_SERVER_START_FAILED');
    assert.deepEqual(error.context, {
      host: '127.0.0.1', port: String(address.port), operation: 'listen',
    });
    assert.equal(error.cause.code, 'EADDRINUSE');

    const cliError = runCli(root, ['dev'], { PORT: String(address.port) });
    assert.ifError(cliError.error);
    assert.equal(cliError.status, 1);
    assert.equal(cliError.stdout, '');
    assert.match(cliError.stderr, /Could not start the development server.*EADDRINUSE/);
    assert.doesNotMatch(cliError.stderr, /at startDevServer/);
  } finally {
    await new Promise((resolve, reject) => occupied.close((error) => error ? reject(error) : resolve()));
  }
});

test('discovers one deterministic manifest for routes, layout, 404, and assets', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  assert.equal(manifest.pagesDirectory, path.join(root, 'src', 'pages'));
  assert.equal(manifest.publicDirectory, path.join(root, 'public'));
  assert.equal(manifest.outputDirectory, path.join(root, 'dist'));
  assert.equal(manifest.basePath, '/');
  assert.deepEqual(manifest.routes.map(({ pathname, source, output }) => ({ pathname, source, output })), [
    { pathname: '/', source: 'index.html', output: 'index.html' },
    { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  ]);
  assert.equal(manifest.layout, '_layout.html');
  assert.equal(manifest.notFound, '404.html');
  assert.deepEqual(manifest.assets.map((asset) => asset.urlPath), ['/assets/site.css']);
});

test('normalizes Windows-authored directory separators consistently across check, build, and dev watching', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-config-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pagesDirectory = path.join(root, 'content', 'pages');
  const publicDirectory = path.join(root, 'static', 'files');
  const outputDirectory = path.join(root, 'release', 'site');
  await mkdir(pagesDirectory, { recursive: true });
  await mkdir(publicDirectory, { recursive: true });
  await writeFile(path.join(pagesDirectory, 'index.html'), page('Configured home', '<h1>Configured home</h1><a href="/about/">About</a>'));
  const configuredLayout = layout.replace('<title>Site shell</title>', '<link rel="stylesheet" href="/assets/site.css"><title>Site shell</title>');
  await writeFile(path.join(pagesDirectory, '_layout.html'), configuredLayout);
  await writeFile(path.join(pagesDirectory, '404.html'), page('Configured not found', '<h1>Configured 404</h1><a href="/">Home</a>'));
  await writeFile(path.join(publicDirectory, 'site.txt'), 'configured public directory');
  await writeFile(path.join(publicDirectory, 'site.css'), 'body { background: url("/images/site.svg"); }');
  const configPath = path.join(root, 'vjsrouter.config.json');
  const writeConfig = (settings) => writeFile(configPath, `${JSON.stringify(settings, null, 2)}\n`);
  const initialSettings = {
    pagesDirectory: 'content\\pages',
    publicDirectory: 'static\\files',
    outputDirectory: 'release\\site',
    basePath: '/docs',
  };
  await writeConfig(initialSettings);

  const manifest = await checkSite(root);
  assert.equal(manifest.pagesDirectory, pagesDirectory);
  assert.equal(manifest.publicDirectory, publicDirectory);
  assert.equal(manifest.outputDirectory, outputDirectory);
  assert.equal(manifest.basePath, '/docs/');
  assert.equal(manifest.routes[0].pathname, '/docs/');
  assert.equal(manifest.assets.find((asset) => asset.source === 'site.txt').urlPath, '/docs/site.txt');
  const built = await buildSite(root);
  assert.equal(built.outputDirectory, outputDirectory);
  const builtHome = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
  assert.match(builtHome, /Configured home/);
  assert.match(builtHome, /Shared header/);
  assert.match(builtHome, /href="\/docs\/assets\/site\.css"/);
  assert.match(builtHome, /href="\/docs\/about\/"/);
  assert.match(await readFile(path.join(outputDirectory, '404.html'), 'utf8'), /href="\/docs\/"/);
  assert.equal(await readFile(path.join(outputDirectory, 'site.txt'), 'utf8'), 'configured public directory');
  assert.equal(
    await readFile(path.join(outputDirectory, 'site.css'), 'utf8'),
    'body { background: url("/docs/images/site.svg"); }',
  );

  const waiters = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 25,
    reconciliationIntervalMs: 1_000,
    onUpdate: (state) => {
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        const waiter = waiters[index];
        if (!waiter.matches(state)) continue;
        waiters.splice(index, 1);
        clearTimeout(waiter.timeout);
        waiter.resolve(state);
      }
    },
  });
  const server = await startDevServer(watcher.state, { host: '127.0.0.1', port: 0 });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const baseAlias = await fetch(`${base}/docs?from=nav`, { redirect: 'manual' });
  assert.equal(baseAlias.status, 308);
  assert.equal(baseAlias.headers.get('location'), '/docs/?from=nav');
  const prefixedHome = await fetch(`${base}/docs/`);
  assert.equal(prefixedHome.status, 200);
  const prefixedHomeHtml = await prefixedHome.text();
  assert.match(prefixedHomeHtml, /href="\/docs\/about\/"/);
  assert.match(prefixedHomeHtml, /__vjsrouter\/client\.js\?v=\d+/);
  const reloadClientPath = prefixedHomeHtml.match(/src="(\/docs\/__vjsrouter\/client\.js\?v=\d+)"/)?.[1];
  assert.ok(reloadClientPath);
  const reloadClient = await fetch(`${base}${reloadClientPath}`);
  assert.match(await reloadClient.text(), /\/docs\/__vjsrouter\/events/);
  assert.equal((await fetch(`${base}/`)).status, 404);
  const baseCss = await fetch(`${base}/docs/site.css`);
  assert.match(await baseCss.text(), /\/docs\/images\/site\.svg/);
  const waitForUpdate = (matches, description) => new Promise((resolve, reject) => {
    const waiter = {
      matches,
      resolve,
      reject,
      timeout: setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index !== -1) waiters.splice(index, 1);
        reject(new Error(`Timed out waiting for ${description}.`));
      }, 6_000),
    };
    waiters.push(waiter);
  });

  try {
    const alternatePages = path.join(root, 'alternate', 'pages');
    const alternatePublic = path.join(root, 'alternate', 'assets');
    await mkdir(path.join(alternatePages, 'about'), { recursive: true });
    await mkdir(alternatePublic, { recursive: true });
    await writeFile(path.join(alternatePages, 'index.html'), page('Alternate home', '<h1>Alternate home</h1>'));
    await writeFile(path.join(alternatePages, 'about', 'index.html'), page('About', '<h1>About from alternate pages</h1>'));
    await writeFile(path.join(alternatePublic, 'alternate.txt'), 'alternate public directory');

    let updated = waitForUpdate(
      (state) => state.error === null && state.manifest.pagesDirectory === alternatePages && state.basePath === '/manual/v2/',
      'the new directory and base-path configuration to become active',
    );
    await writeConfig({
      pagesDirectory: 'alternate/pages',
      publicDirectory: 'alternate/assets',
      outputDirectory: 'alternate/build',
      basePath: '/manual/v2',
    });
    await updated;
    assert.equal(watcher.state.error, null);
    assert.equal(watcher.state.manifest.pagesDirectory, alternatePages);
    assert.equal(watcher.state.manifest.basePath, '/manual/v2/');

    const about = await fetch(`${base}/manual/v2/about/`);
    assert.equal(about.status, 200);
    const aboutHtml = await about.text();
    assert.match(aboutHtml, /About from alternate pages/);
    assert.match(aboutHtml, /src="\/manual\/v2\/__vjsrouter\/client\.js\?v=\d+"/);
    const asset = await fetch(`${base}/manual/v2/alternate.txt`);
    assert.equal(await asset.text(), 'alternate public directory');
    assert.equal((await fetch(`${base}/alternate.txt`)).status, 404);

    updated = waitForUpdate(
      (state) => state.error === null && state.manifest.routes.some((route) => route.pathname === '/manual/v2/guides/'),
      'the newly added guide route to become active',
    );
    const guides = path.join(alternatePages, 'guides');
    await mkdir(guides);
    await writeFile(path.join(guides, 'index.html'), page('Guides', '<h1>Guides</h1>'));
    await updated;
    assert.equal((await fetch(`${base}/manual/v2/guides/`)).status, 200);
  } finally {
    watcher.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('classifies Windows absolute and drive-relative config paths consistently on every host', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  for (const pagesDirectory of ['C:\\outside\\pages', '\\\\server\\share\\pages', 'C:relative-pages']) {
    await writeFile(configPath, JSON.stringify({ pagesDirectory }));
    const error = await checkSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error, `expected ${pagesDirectory} to be rejected`);
    assert.match(error.message, /pagesDirectory.*must be relative to the project directory/);
    assert.equal(error.code, 'INVALID_PROJECT_CONFIG');
    assert.deepEqual(error.context, { configFile: 'vjsrouter.config.json', setting: 'pagesDirectory' });

    const cli = runCli(root, ['check']);
    assert.ifError(cli.error);
    assert.equal(cli.status, 1);
    assert.equal(cli.stdout, '');
    assert.match(cli.stderr, /pagesDirectory.*must be relative to the project directory/);
    assert.doesNotMatch(cli.stderr, /at main|UserError/);
  }
});

test('accepts a UTF-8 BOM in a Windows-authored project configuration file', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await writeFile(configPath, `\uFEFF${JSON.stringify({ basePath: '/docs' })}`, 'utf8');

  const manifest = await checkSite(root);
  assert.equal(manifest.basePath, '/docs/');
  assert.equal(manifest.routes.find((route) => route.source === 'index.html')?.pathname, '/docs/');
});

test('classifies a config filesystem read failure separately from malformed config content', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await mkdir(configPath);

  const error = await checkSite(root).then(() => null, (caught) => caught);
  assert.ok(error instanceof Error);
  assert.match(error.message, /Could not read vjsrouter\.config\.json/);
  assert.equal(error.code, 'PROJECT_READ_FAILED');
  assert.deepEqual(error.context, { source: 'vjsrouter.config.json', role: 'config' });
  assert.ok(error.cause instanceof Error);
  assert.equal(error.cause.code, 'EISDIR');

  const buildError = await buildSite(root).then(() => null, (caught) => caught);
  assert.ok(buildError instanceof Error);
  assert.match(buildError.message, /Could not read vjsrouter\.config\.json/);
  assert.equal(buildError.code, 'PROJECT_READ_FAILED');
  assert.deepEqual(buildError.context, { source: 'vjsrouter.config.json', role: 'config' });
  assert.equal(buildError.cause.code, 'EISDIR');
});

test('classifies filesystem failures while validating configured directory paths', async (t) => {
  const root = await makeProject(t);
  const target = path.join(root, 'src');
  const injected = Object.assign(new Error('Injected lstat denial'), { code: 'EACCES' });
  const originalLstat = fsPromises.lstat;
  try {
    fsPromises.lstat = async (candidate, ...args) => {
      if (path.resolve(candidate) === target) throw injected;
      return originalLstat(candidate, ...args);
    };
    syncBuiltinESMExports();

    const error = await checkSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not inspect the "pagesDirectory" directory path src/);
    assert.equal(error.code, 'PROJECT_READ_FAILED');
    assert.deepEqual(error.context, {
      path: 'src', setting: 'pagesDirectory', role: 'directory-validation',
    });
    assert.equal(error.cause, injected);
  } finally {
    fsPromises.lstat = originalLstat;
    syncBuiltinESMExports();
  }
});

test('classifies page and public directory scan failures with paths and original causes', async (t) => {
  const root = await makeProject(t);
  const pages = path.join(root, 'src', 'pages');
  const failures = [
    { directory: pages, role: 'pages-directory' },
    { directory: path.join(pages, 'about'), role: 'pages-directory' },
    { directory: path.join(root, 'public', 'assets'), role: 'public-directory' },
  ];
  const originalReaddir = fsPromises.readdir;

  try {
    for (const target of failures) {
      const injected = Object.assign(new Error(`Injected read failure for ${target.directory}`), { code: 'EACCES' });
      fsPromises.readdir = async (directory, ...args) => {
        if (path.resolve(directory) === target.directory) throw injected;
        return originalReaddir(directory, ...args);
      };
      syncBuiltinESMExports();

      const error = await discoverSite(root).then(() => null, (caught) => caught);
      assert.ok(error instanceof Error);
      assert.match(error.message, /Could not read (pages|public)-directory/);
      assert.equal(error.code, 'PROJECT_READ_FAILED');
      assert.deepEqual(error.context, { path: target.directory, role: target.role });
      assert.equal(error.cause, injected);
    }
  } finally {
    fsPromises.readdir = originalReaddir;
    syncBuiltinESMExports();
  }
});

test('rejects invalid project configuration rather than silently using defaults', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');

  await writeFile(configPath, JSON.stringify({ pagesDirectory: 'src/pages' }));
  const partial = await checkSite(root);
  assert.equal(partial.publicDirectory, path.join(root, 'public'));
  assert.equal(partial.outputDirectory, path.join(root, 'dist'));

  await writeFile(configPath, '{ invalid json');
  await assert.rejects(checkSite(root), (error) => error.message.includes('Could not parse vjsrouter.config.json'));
  const parseConfigError = await checkSite(root).then(() => null, (error) => error);
  assert.equal(parseConfigError.code, 'INVALID_PROJECT_CONFIG');
  assert.deepEqual(parseConfigError.context, { configFile: 'vjsrouter.config.json' });
  assert.ok(parseConfigError.cause instanceof SyntaxError, 'the original JSON parse cause remains available');

  await writeFile(configPath, JSON.stringify({ pagesDirectory: '../outside' }));
  await assert.rejects(checkSite(root), /cannot contain "\.\."/);

  await writeFile(configPath, JSON.stringify({ outputDirectory: 'src/pages/generated' }));
  await assert.rejects(checkSite(root), /must not overlap/);

  await writeFile(configPath, JSON.stringify({ pageDirectory: 'src/pages' }));
  await assert.rejects(checkSite(root), /unknown setting "pageDirectory"/);

  await writeFile(configPath, JSON.stringify({ outputDirectory: '.git' }));
  await assert.rejects(checkSite(root), /cannot overlap the config file, \.git, or node_modules/);

  await writeFile(configPath, JSON.stringify({ pagesDirectory: root }));
  await assert.rejects(checkSite(root), /must be relative to the project directory/);

  const linkedPages = path.join(root, 'linked-pages');
  await symlink(path.join(root, 'src', 'pages'), linkedPages, process.platform === 'win32' ? 'junction' : 'dir');
  await writeFile(configPath, JSON.stringify({ pagesDirectory: 'linked-pages' }));
  await assert.rejects(checkSite(root), /cannot pass through symbolic link/);

  await writeFile(configPath, JSON.stringify({ basePath: '//docs/' }));
  await assert.rejects(checkSite(root), /basePath.*must start with one slash/);

  await writeFile(configPath, JSON.stringify({ basePath: '/Docs/' }));
  await assert.rejects(checkSite(root), /basePath.*segments must use lower-case/);

  await writeFile(configPath, JSON.stringify({ basePath: '/docs?preview=1' }));
  await assert.rejects(checkSite(root), /basePath.*must not contain/);

  const structuredConfigError = await checkSite(root).then(() => null, (error) => error);
  assert.equal(structuredConfigError.code, 'INVALID_PROJECT_CONFIG');
  assert.deepEqual(structuredConfigError.context, { configFile: 'vjsrouter.config.json', setting: 'basePath' });
  assert.ok(Object.isFrozen(structuredConfigError.context), 'error context is immutable for downstream diagnostic consumers');
});

test('matches representative HTML and CSS rewrite fixtures byte-for-byte and remains idempotent', async () => {
  const fixture = (name) => new URL(`./fixtures/html-rewrite/${name}`, import.meta.url);
  const [html, htmlExpected, css, cssExpected] = await Promise.all([
    readFile(fixture('representative-page.html'), 'utf8'),
    readFile(fixture('representative-page.expected.html'), 'utf8'),
    readFile(fixture('representative-stylesheet.css'), 'utf8'),
    readFile(fixture('representative-stylesheet.expected.css'), 'utf8'),
  ]);

  const rewrittenHtml = rewriteHtmlUrls(html, '/manual/');
  const rewrittenCss = rewriteCssUrls(css, '/manual/');
  assert.equal(rewrittenHtml, htmlExpected);
  assert.equal(rewrittenCss, cssExpected);
  assert.equal(rewriteHtmlUrls(rewrittenHtml, '/manual/'), rewrittenHtml);
  assert.equal(rewriteCssUrls(rewrittenCss, '/manual/'), rewrittenCss);
  assert.equal(rewriteHtmlUrls(html, '/'), html, 'root base path preserves the complete HTML fixture byte-for-byte');
  assert.equal(rewriteCssUrls(css, '/'), css, 'root base path preserves the complete CSS fixture byte-for-byte');
});

test('traverses deeply nested HTML iteratively for URL rewriting and layout composition', () => {
  const depth = 12_000;
  const nested = `${'<div>'.repeat(depth)}<a href="/deep">nested</a><template><img src="/template-image"></template>${'</div>'.repeat(depth)}`;
  const source = `<!doctype html><html><head><title>Deep tree</title></head><body>${nested}</body></html>`;
  const rewritten = rewriteHtmlUrls(source, '/docs/');
  assert.ok(rewritten.includes('<a href="/docs/deep">nested</a>'));
  assert.ok(rewritten.includes('<img src="/docs/template-image">'));

  const composed = composeLayout(
    '<!doctype html><html><head><title>Shell</title><!-- vjs:head --></head><body><!-- vjs:content --></body></html>',
    source,
  );
  assert.ok(composed.includes('<a href="/deep">nested</a>'));
  assert.ok(composed.includes('<img src="/template-image">'));
});

test('rewrites thousands of disjoint HTML URL locations without changing untouched bytes', () => {
  const count = 5_000;
  const images = Array.from({ length: count }, (_, index) => `<img src="/asset-${index}.png" alt="unchanged">`).join('');
  const source = `<!doctype html><html><head><title>Many URLs</title></head><body>${images}</body></html>`;
  const expected = source.replaceAll('src="/', 'src="/docs/');
  assert.equal(rewriteHtmlUrls(source, '/docs/'), expected);
});

test('prefixes local root-relative HTML and CSS URLs without reformatting other source', () => {
  const source = '<!doctype html>\n<html><head>\n<link href="/css/site.css">\n<link href="/manual/already.css">\n<link href="//cdn.example.test/site.css">\n<style>\n.hero { background: url(\'/img/hero.svg\'); }\n</style>\n</head><body>\n<a href="/about/?from=top#intro">About</a>\n<img src="/img/photo.jpg" srcset="/img/small.jpg 1x, /img/large.jpg 2x, //cdn.example.test/remote.jpg 3x, data:image/svg+xml,%3Csvg 4x">\n<link rel="preload" as="image" imagesrcset="/img/hero-small.jpg 1x, /manual/hero-current.jpg 1.5x, /img/hero-large.jpg 2x, //cdn.example.test/hero.jpg 3x">\n<div style="background-image: url(/img/pattern.svg)"></div>\n<a href="#section">Section</a><a href="https://example.test/page">External</a>\n<p>  Keep this whitespace.  </p>\n</body></html>';
  const rewritten = rewriteHtmlUrls(source, '/manual/');

  assert.match(rewritten, /href="\/manual\/css\/site\.css"/);
  assert.match(rewritten, /href="\/manual\/already\.css"/);
  assert.match(rewritten, /href="\/\/cdn\.example\.test\/site\.css"/);
  assert.match(rewritten, /href="\/manual\/about\/\?from=top#intro"/);
  assert.match(rewritten, /src="\/manual\/img\/photo\.jpg"/);
  assert.match(rewritten, /srcset="\/manual\/img\/small\.jpg 1x, \/manual\/img\/large\.jpg 2x, \/\/cdn\.example\.test\/remote\.jpg 3x, data:image\/svg\+xml,%3Csvg 4x"/);
  assert.match(rewritten, /imagesrcset="\/manual\/img\/hero-small\.jpg 1x, \/manual\/hero-current\.jpg 1\.5x, \/manual\/img\/hero-large\.jpg 2x, \/\/cdn\.example\.test\/hero\.jpg 3x"/);
  assert.match(rewritten, /url\('\/manual\/img\/hero\.svg'\)/);
  assert.match(rewritten, /url\(\/manual\/img\/pattern\.svg\)/);
  assert.match(rewritten, /href="#section"/);
  assert.match(rewritten, /href="https:\/\/example\.test\/page"/);
  assert.ok(rewritten.includes('<p>  Keep this whitespace.  </p>'));

  const css = '@import "/css/base.css";\n.hero { background: url(\'/img/hero.svg\'); }\n.external { background: url(//cdn.example.test/image.svg); }\n';
  assert.equal(
    rewriteCssUrls(css, '/manual/'),
    '@import "/manual/css/base.css";\n.hero { background: url(\'/manual/img/hero.svg\'); }\n.external { background: url(//cdn.example.test/image.svg); }\n',
  );
});

test('rewrites CSS-escaped URL paths and escaped url() function names conservatively', () => {
  const css = String.raw`.hex { background: url(\2f img\2f hero.svg); }
.function { background: u\72l(\2f assets\2f icon.svg); }
.quoted { background: URL("\2f img\2f quoted.svg"); }
@import "\2f css\2f theme.css";
.relative { background: url(\69 mages/relative.svg); }
.external { background: url(https\3a //cdn.example.test/image.svg); }
`;
  const rewritten = rewriteCssUrls(css, '/manual/');
  assert.match(rewritten, /url\(\/manual\/img\/hero\.svg\)/);
  assert.match(rewritten, /u\\72l\(\/manual\/assets\/icon\.svg\)/);
  assert.match(rewritten, /URL\("\/manual\/img\/quoted\.svg"\)/);
  assert.match(rewritten, /@import "\/manual\/css\/theme\.css"/);
  assert.match(rewritten, /url\(\\69 mages\/relative\.svg\)/);
  assert.match(rewritten, /url\(https\\3a \/\/cdn\.example\.test\/image\.svg\)/);
  const escapedNewline = String.raw`.continued { background: url("/images/\
hero.svg"); }`;
  assert.equal(rewriteCssUrls(escapedNewline, '/manual/'), escapedNewline,
    'line-continuation escapes stay unchanged outside the supported rewrite subset');
});

test('CSS URL rewriting changes only well-formed URL tokens and preserves malformed unquoted values', () => {
  const source = [
    '.quoted-space { background: url("/images/hero image.svg"); }',
    String.raw`.escaped-space { background: url(/images/hero\ image.svg); }`,
    '.unquoted-space { background: url(/images/hero image.svg); }',
    '.quoted-parens { background: url("/images/(hero).svg"); }',
    '.unquoted-parens { background: url(/images/(hero).svg); }',
    String.raw`.escaped-parens { background: url(/images/\(hero\).svg); }`,
    '.comment-token { background: url(/* note */ /images/hero.svg); }',
    '.quoted-token { background: url(/images/"hero".svg); }',
    '.comma { background: url(/images/hero,small.svg); }',
  ].join('\n');
  const rewritten = rewriteCssUrls(source, '/manual/');
  assert.match(rewritten, /url\("\/manual\/images\/hero%20image\.svg"\)/);
  assert.match(rewritten, /url\(\/manual\/images\/hero%20image\.svg\)/,
    'an escaped space is decoded by CSS then represented as a URL-safe percent escape');
  assert.match(rewritten, /url\(\/images\/hero image\.svg\)/,
    'invalid unescaped whitespace in an unquoted URL must be preserved');
  assert.match(rewritten, /url\("\/manual\/images\/\(hero\)\.svg"\)/);
  assert.match(rewritten, /url\(\/images\/\(hero\)\.svg\)/,
    'unquoted literal parentheses are not rewritten into another invalid token');
  assert.ok(rewritten.includes(String.raw`url(/images/\(hero\).svg)`),
    'escaped unquoted parentheses remain in the supported-but-unrewritten set');
  assert.match(rewritten, /url\(\/\* note \*\/ \/images\/hero\.svg\)/,
    'comment-like malformed tokens are not reinterpreted as a pathname');
  assert.match(rewritten, /url\(\/images\/"hero"\.svg\)/);
  assert.match(rewritten, /url\(\/manual\/images\/hero,small\.svg\)/,
    'commas are allowed URL characters and must not be treated as candidate delimiters');
  assert.equal(rewriteCssUrls(rewritten, '/manual/'), rewritten, 'rewrite stays idempotent');
});

test('walks and serializes deeply nested CSS values iteratively', () => {
  const depth = 12_000;
  const nestedUrl = `${'f('.repeat(depth)}url(/deep)${')'.repeat(depth)}`;
  const rewritten = rewriteCssUrls(`a{background:${nestedUrl}}`, '/docs/');
  assert.ok(rewritten.includes('url(/docs/deep)'));
  assert.equal(rewritten.length, `a{background:${nestedUrl.replace('url(/deep)', 'url(/docs/deep)')}}`.length);

  const imported = rewriteCssUrls(`@import ${nestedUrl};`, '/docs/');
  assert.ok(imported.includes('url(/docs/deep)'));
});

test('CSS URL rewriting is deterministic and idempotent across seeded valid syntax combinations', () => {
  const paths = [
    '/images/icon.svg',
    '/manual/already-prefixed.svg',
    'images/relative.svg',
    '//cdn.example.test/remote.svg',
    'https://cdn.example.test/absolute.svg',
    '#local-fragment',
    'data:image/svg+xml,%3Csvg',
    String.raw`\2f images\2f escaped.svg`,
    String.raw`\69 mages/escaped-relative.svg`,
  ];
  const quotes = ['', '"', "'"];
  const functionNames = ['url', 'URL', String.raw`u\72l`];
  let seed = 0x5eed1234;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };

  for (let index = 0; index < 96; index++) {
    const pathA = paths[next() % paths.length];
    const pathB = paths[next() % paths.length];
    const quoteA = quotes[next() % quotes.length];
    const quoteB = quotes[next() % quotes.length];
    const functionName = functionNames[next() % functionNames.length];
    const tokenA = `${functionName}(${quoteA}${pathA}${quoteA})`;
    const tokenB = `url(${quoteB}${pathB}${quoteB})`;
    const source = [
      index % 3 === 0 ? `@import ${quoteA}${pathA}${quoteA};` : '',
      `.case-${index} { background-image: image-set(${tokenA} 1x, ${tokenB} 2x); }`,
      `.preserve-${index} { content: "url(/not-an-actual-reference.svg)"; }`,
    ].filter(Boolean).join('\n');
    const transformed = rewriteCssUrls(source, '/manual/');
    assert.equal(rewriteCssUrls(transformed, '/manual/'), transformed, `non-idempotent CSS case ${index}`);
    assert.equal(rewriteCssUrls(source, '/'), source, `root-path output changed for CSS case ${index}`);
  }
});

test('HTML URL rewriting preserves generated srcset candidates and unsupported contexts', () => {
  const pathCases = [
    '/images/hero.png',
    '/manual/already-prefixed.png',
    'images/relative.png',
    '//cdn.example.test/remote.png',
    'data:image/svg+xml,%3Csvg,%3C/path%3E',
  ];
  let seed = 0x51c0ffee;
  const next = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed;
  };

  for (let index = 0; index < 64; index++) {
    const candidates = pathCases.map((candidate, candidateIndex) =>
      `${candidate.replaceAll('.png', `-${index}.png`)} ${candidateIndex + 1}x`);
    for (let cursor = candidates.length - 1; cursor > 0; cursor--) {
      const other = next() % (cursor + 1);
      [candidates[cursor], candidates[other]] = [candidates[other], candidates[cursor]];
    }
    const srcset = candidates.join(', ');
    const expectedSrcset = candidates.map((candidate) => {
      const [url, descriptor] = candidate.split(' ');
      if (url?.startsWith('/') && !url.startsWith('//') && !url.startsWith('/manual/')) {
        return `/manual${url} ${descriptor}`;
      }
      return candidate;
    }).join(', ');
    const source = `<!doctype html><html><head><title>Case ${index}</title></head><body><a href="/pages/item-${index}.html?mode=full#top">Link</a><img srcset="${srcset}" data-note="/keep/${index}.png"><script>const raw = "/script/${index}.png";</script><p>/plain/${index}.png</p></body></html>`;
    const rewritten = rewriteHtmlUrls(source, '/manual/');

    assert.ok(rewritten.includes(`href="/manual/pages/item-${index}.html?mode=full#top"`));
    assert.ok(rewritten.includes(`srcset="${expectedSrcset}"`), `srcset candidate order/values changed in case ${index}`);
    assert.ok(rewritten.includes(`data-note="/keep/${index}.png"`));
    assert.ok(rewritten.includes(`<script>const raw = "/script/${index}.png";</script>`));
    assert.ok(rewritten.includes(`<p>/plain/${index}.png</p>`));
    assert.equal(rewriteHtmlUrls(rewritten, '/manual/'), rewritten, `non-idempotent HTML case ${index}`);
  }
});

test('srcset rewriting preserves descriptor syntax and recovers candidates at HTML whitespace boundaries', () => {
  const cases = [
    [
      '/one.png 1x,\t/two.png 320w, /three.png 240h',
      '/manual/one.png 1x,\t/manual/two.png 320w, /manual/three.png 240h',
    ],
    [
      ',, /first.png,, /second.png 2x',
      ',, /manual/first.png,, /manual/second.png 2x',
    ],
    [
      'data:image/svg+xml,%3Csvg,%3C/path%3E 1x, /local.png 2x',
      'data:image/svg+xml,%3Csvg,%3C/path%3E 1x, /manual/local.png 2x',
    ],
    [
      '/bad.png nope, /after.png 1x, /next.png 2x',
      '/manual/bad.png nope, /manual/after.png 1x, /manual/next.png 2x',
    ],
    [
      '/duplicate.png 1x 2x, /valid.png 3x',
      '/manual/duplicate.png 1x 2x, /manual/valid.png 3x',
    ],
    [
      '/nested.png type(foo,bar), /after-nested.png 3x',
      '/manual/nested.png type(foo,bar), /manual/after-nested.png 3x',
    ],
    [
      'relative.png 1x, //cdn.example.test/image.png 2x, /root.png 3x',
      'relative.png 1x, //cdn.example.test/image.png 2x, /manual/root.png 3x',
    ],
    [
      '/one.png,/two.png 2x',
      '/manual/one.png,/two.png 2x',
    ],
  ];

  for (const [srcset, expected] of cases) {
    const source = `<img srcset="${srcset}">`;
    const rewritten = rewriteHtmlUrls(source, '/manual/');
    assert.equal(rewritten, `<img srcset="${expected}">`, `unexpected candidate handling for ${srcset}`);
    assert.equal(rewriteHtmlUrls(rewritten, '/manual/'), rewritten, 'srcset rewrite should be idempotent');
  }

  const unmatchedParenthesis = '<img srcset="/first.png type(foo, /second.png 2x">';
  assert.equal(
    rewriteHtmlUrls(unmatchedParenthesis, '/manual/'),
    '<img srcset="/manual/first.png type(foo, /second.png 2x">',
    'commas still nested inside an unclosed descriptor parenthesis are not guessed as candidate boundaries',
  );
});

test('normalizes request-target paths once and never turns them into filesystem paths', () => {
  const cases = [
    ['/about?from=nav', { pathname: '/about/', assetPathname: '/about', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/about/index.html?from=nav', { pathname: '/about/', assetPathname: '/about/index.html', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/about//?from=nav', { pathname: '/about/', assetPathname: '/about/', search: '?from=nav', hash: '', needsRedirect: true }],
    ['/%61bout/', { pathname: '/about/', assetPathname: '/about/', search: '', hash: '', needsRedirect: true }],
    ['/about?from=a%2Fb#section', { pathname: '/about/', assetPathname: '/about', search: '?from=a%2Fb', hash: '#section', needsRedirect: true }],
    ['/%252e%252e/', { pathname: '/%252e%252e/', assetPathname: '/%252e%252e/', search: '', hash: '', needsRedirect: false }],
    ['/guide%3Fpart/', { pathname: '/guide%3Fpart/', assetPathname: '/guide%3Fpart/', search: '', hash: '', needsRedirect: false }],
    ['/café/', { pathname: '/caf%C3%A9/', assetPathname: '/caf%C3%A9/', search: '', hash: '', needsRedirect: true }],
    ['/%E2%98%83/', { pathname: '/%E2%98%83/', assetPathname: '/%E2%98%83/', search: '', hash: '', needsRedirect: false }],
  ];

  for (const [requestTarget, expected] of cases) {
    assert.deepEqual(normalizeRequestPath(requestTarget), expected, requestTarget);
    const canonical = normalizeRequestPath(expected.pathname);
    assert.equal(canonical.pathname, expected.pathname, `${requestTarget} must normalize idempotently`);
    assert.equal(canonical.needsRedirect, false, `${requestTarget} canonical path must not redirect again`);
    const canonicalAssetPath = normalizeRequestPath(expected.assetPathname);
    assert.equal(canonicalAssetPath.assetPathname, expected.assetPathname,
      `${requestTarget} asset pathname must normalize idempotently`);
  }
});

test('canonicalizes route aliases while preserving queries and rejecting unsafe paths', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);

  const resolutions = [
    ['/', 'page'],
    ['/about/', 'page'],
    ['/about', 'redirect', '/about/'],
    ['/about/index.html?from=nav', 'redirect', '/about/?from=nav'],
    ['/about//?from=nav', 'redirect', '/about/?from=nav'],
    ['/%61bout/?from=a%2Fb', 'redirect', '/about/?from=a%2Fb'],
    ['/index.html?from=nav', 'redirect', '/?from=nav'],
    ['/About/', 'not-found'],
    ['/missing/', 'not-found'],
  ];
  for (const [requestTarget, expectedKind, expectedLocation] of resolutions) {
    const result = resolveRoute(manifest, requestTarget);
    assert.equal(result.kind, expectedKind, requestTarget);
    if (expectedLocation) assert.equal(result.location, expectedLocation, requestTarget);
  }

  const unsafePaths = [
    ['/a%2Fb/', /Unsafe route path segment/],
    ['/a%2fb/', /Unsafe route path segment/],
    ['/a%5Cb/', /Unsafe route path segment/],
    ['/a%5cb/', /Unsafe route path segment/],
    [String.raw`/a\b/`, /Unsafe route path segment/],
    ['/./about/', /Unsafe route path segment/],
    ['/../about/', /Unsafe route path segment/],
    ['/%2e/about/', /Unsafe route path segment/],
    ['/%2E%2e/about/', /Unsafe route path segment/],
    ['/a%00/', /Unsafe route path segment/],
    ['/a%1F/', /Unsafe route path segment/],
    ['/a%7F/', /Unsafe route path segment/],
    ['/%2e%2e/private/', /Unsafe route path segment/],
    ['/%ZZ/', /Malformed percent escape/],
    ['//example.com/', /single slash/],
  ];
  for (const [requestTarget, expectedError] of unsafePaths) {
    assert.throws(() => normalizeRequestPath(requestTarget), expectedError);
  }
  let structuredPathError;
  try {
    normalizeRequestPath('/a%2Fb/');
  } catch (error) {
    structuredPathError = error;
  }
  assert.ok(structuredPathError instanceof Error);
  assert.equal(structuredPathError.code, 'INVALID_ROUTE_PATH');
  assert.deepEqual(structuredPathError.context, {
    requestTarget: '/a%2Fb/', segment: 'a%2Fb', reason: 'unsafe-segment',
  });
});

test('route directory names remain lower-case ASCII kebab-case without implicit Unicode normalization', async (t) => {
  const root = await makeProject(t);
  const pages = path.join(root, 'src', 'pages');
  const invalidSegments = [
    'Uppercase',
    'café',
    '東京',
    'cafe\u0301',
    'under_score',
    'double--hyphen',
    'trailing-',
    '.hidden',
    'v1.0',
  ];

  for (const segment of invalidSegments) {
    const directory = path.join(pages, segment);
    await mkdir(directory);
    await assert.rejects(
      discoverSite(root),
      /Use lower-case ASCII letters and digits separated by single hyphens/,
      `expected ${JSON.stringify(segment)} to be rejected without normalization`,
    );
    await rm(directory, { recursive: true });
  }

  for (const segment of ['getting-started', 'v2']) {
    const directory = path.join(pages, segment);
    await mkdir(directory);
    await writeFile(path.join(directory, 'index.html'), page(segment, `<h1>${segment}</h1>`));
  }
  const manifest = await discoverSite(root);
  assert.ok(manifest.routes.some(({ pathname }) => pathname === '/getting-started/'));
  assert.ok(manifest.routes.some(({ pathname }) => pathname === '/v2/'));
});

test('rejects unsupported page paths and symbolic links', async (t) => {
  const root = await makeProject(t);
  const pages = path.join(root, 'src', 'pages');
  await mkdir(path.join(pages, 'Bad Name'));
  await assert.rejects(discoverSite(root), /Invalid route directory/);
  await rm(path.join(pages, 'Bad Name'), { recursive: true });

  await writeFile(path.join(pages, 'draft.html'), '<!doctype html>');
  await assert.rejects(discoverSite(root), /Pages must be named index.html/);
  await rm(path.join(pages, 'draft.html'));

  await symlink(
    path.join(root, 'public'),
    path.join(pages, 'external'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  await assert.rejects(discoverSite(root), /Symbolic links are not allowed/);
});

test('resolves canonical pages, redirects aliases, and returns not-found otherwise', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  assert.equal(resolveRoute(manifest, '/about/').kind, 'page');
  assert.deepEqual(resolveRoute(manifest, '/about?from=nav'), {
    kind: 'redirect',
    statusCode: 308,
    location: '/about/?from=nav',
    route: { pathname: '/about/', source: 'about/index.html', output: 'about/index.html' },
  });
  assert.equal(resolveRoute(manifest, '/missing/').kind, 'not-found');
});

test('validates full HTML documents even when no layout is configured', async (t) => {
  const root = await makeProject(t, { withLayout: false });
  await checkSite(root);
  await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), '<h1>Only a fragment</h1>');
  await assert.rejects(
    checkSite(root),
    /Invalid page about\/index\.html: Page about\/index\.html must be a complete HTML document/,
  );
});

test('preserves structured build errors raised by the captured page-source reader', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  const changedInputError = new UserError('Input changed while it was being captured.', {
    code: 'BUILD_INPUT_CHANGED',
    context: { path: 'pages/index.html', operation: 'read-for-render' },
  });

  const pageError = await renderSourcePage(manifest, 'index.html', async () => { throw changedInputError; })
    .then(() => null, (error) => error);
  assert.equal(pageError, changedInputError, 'the render boundary must not relabel an already classified build error');

  const notFoundError = await renderNotFound({ ...manifest, notFound: null }, async () => { throw changedInputError; })
    .then(() => null, (error) => error);
  assert.equal(notFoundError, changedInputError, 'the built-in 404 path must preserve the same structured source error');
});

test('classifies page, layout, and not-found source read failures separately from composition', async (t) => {
  const root = await makeProject(t);
  const manifest = await discoverSite(root);
  const pageReadCause = new Error('page read denied');
  const pageReadError = await renderSourcePage(manifest, 'index.html', async () => { throw pageReadCause; })
    .then(() => null, (error) => error);
  assert.ok(pageReadError instanceof Error);
  assert.match(pageReadError.message, /Could not read page index\.html/);
  assert.equal(pageReadError.code, 'PROJECT_READ_FAILED');
  assert.deepEqual(pageReadError.context, { source: 'index.html', role: 'page' });
  assert.equal(pageReadError.cause, pageReadCause);

  const layoutReadCause = new Error('layout read denied');
  const layoutReadError = await renderSourcePage(manifest, 'index.html', async (source) => {
    if (source === manifest.layout) throw layoutReadCause;
    return page('Home', '<h1>Home</h1>');
  }).then(() => null, (error) => error);
  assert.equal(layoutReadError.code, 'PROJECT_READ_FAILED');
  assert.deepEqual(layoutReadError.context, { source: '_layout.html', role: 'layout' });
  assert.equal(layoutReadError.cause, layoutReadCause);

  const notFoundLayoutError = await renderNotFound({ ...manifest, notFound: null }, async () => {
    throw layoutReadCause;
  }).then(() => null, (error) => error);
  assert.match(notFoundLayoutError.message, /Could not read layout _layout\.html while rendering the built-in not-found page/);
  assert.equal(notFoundLayoutError.code, 'PROJECT_READ_FAILED');
  assert.deepEqual(notFoundLayoutError.context, {
    source: '_layout.html', role: 'layout', during: 'not-found-render',
  });
  assert.equal(notFoundLayoutError.cause, layoutReadCause);
});

test('composes page metadata and body into the shared layout', () => {
  const output = composeLayout(layout, page('About', '<h1>About page</h1>'));
  assert.match(output, /<title>About<\/title>/);
  assert.match(output, /<meta name="description" content="About">/);
  assert.match(output, /<header>Shared header<\/header>/);
  assert.match(output, /<h1>About page<\/h1>/);
  assert.doesNotMatch(output, /vjs:(head|content)/);
});

test('rejects layout slots and vjs markers hidden in inert template content', () => {
  const nestedContentSlot = layout.replace(
    '<main><!-- vjs:content --></main>',
    '<main><template><!-- vjs:content --></template><!-- vjs:content --></main>',
  );
  assert.throws(() => composeLayout(nestedContentSlot, page('About', '<h1>About page</h1>')), /Expected exactly one <!-- vjs:content --> marker; found 2/);

  const templateOnlySlot = layout.replace(
    '<main><!-- vjs:content --></main>',
    '<main><template><!-- vjs:content --></template></main>',
  );
  assert.throws(() => composeLayout(templateOnlySlot, page('About', '<h1>About page</h1>')), /The <!-- vjs:content --> marker must be inside <body>/);

  const unknownTemplateMarker = layout.replace(
    '<main><!-- vjs:content --></main>',
    '<main><!-- vjs:content --><template><!-- vjs:footer --></template></main>',
  );
  assert.throws(() => composeLayout(unknownTemplateMarker, page('About', '<h1>About page</h1>')), /Unknown layout marker <!-- vjs:footer -->/);

  const pageWithPrivateMarker = page('About', '<template><!-- vjs:page-note --></template><h1>About page</h1>');
  const composedPageMarker = composeLayout(layout, pageWithPrivateMarker);
  assert.match(composedPageMarker, /<!-- vjs:page-note -->/);
});

test('repeated layout composition emits identical deterministic bytes', () => {
  assert.equal(
    composeLayout(layout, page('About', '<h1>About page</h1>')),
    composeLayout(layout, page('About', '<h1>About page</h1>')),
  );
});

test('defines parser repair behavior and rejects duplicate attributes that would be silently dropped', () => {
  const repairablePage = page(
    'Repairable source',
    '<ul><li>first<li>second</ul><p>before<div>block</div>after',
  );
  const repaired = composeLayout(layout, repairablePage);
  assert.match(repaired, /<ul><li>first<\/li><li>second<\/li><\/ul>/,
    'HTML5 optional list-item end tags are repaired by the parser');
  assert.match(repaired, /<p>before<\/p><div>block<\/div>after/,
    'HTML5 paragraph closure around a block element follows parser repair rules');
  assert.equal(composeLayout(layout, repairablePage), repaired, 'parser repair output remains deterministic');

  const duplicateAttributePage = page('Duplicate attribute', '<h1 class="first" class="second">Title</h1>');
  let duplicateAttributeError;
  try {
    composeLayout(layout, duplicateAttributePage);
  } catch (error) {
    duplicateAttributeError = error;
  }
  assert.ok(duplicateAttributeError instanceof Error);
  assert.match(duplicateAttributeError.message, /Page has duplicate HTML attributes at line \d+, column \d+; remove duplicate attributes before composing/);
  assert.equal(duplicateAttributeError.code, 'INVALID_HTML');
  assert.equal(duplicateAttributeError.context.document, 'Page');
  assert.equal(duplicateAttributeError.context.reason, 'duplicate-attribute');
});

test('composes representative HTML without corrupting scripts, styles, SVG, comments, or Unicode', () => {
  const richPage = page(
    'Rich page',
    '<!-- retain this comment --><svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></circle></svg>' +
      '<script>if (1 < 2) window.ready = true;</script><noscript><p>JavaScript is optional.</p></noscript>' +
      '<p>こんにちは, café &amp; tea</p>',
  ).replace('</head>', '<style>body { color: rgb(1, 2, 3); }</style></head>');
  const output = composeLayout(layout, richPage);

  assert.match(output, /<!-- retain this comment -->/);
  assert.match(output, /if \(1 < 2\) window\.ready = true;/);
  assert.match(output, /<style>body \{ color: rgb\(1, 2, 3\); \}<\/style>/);
  assert.match(output, /<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"><\/circle><\/svg>/);
  assert.match(output, /<noscript><p>JavaScript is optional\.<\/p><\/noscript>/);
  assert.match(output, /こんにちは, café &amp; tea/);
});

test('deduplicates matching document metadata and rejects conflicts', () => {
  const output = composeLayout(layout, page('About', '<h1>About page</h1>'));
  assert.equal((output.match(/<meta charset=/g) ?? []).length, 1);
  assert.equal((output.match(/<meta name="viewport"/g) ?? []).length, 1);

  const conflictingViewport = page('About', '<h1>About page</h1>').replace(
    'content="width=device-width, initial-scale=1"',
    'content="width=device-width, initial-scale=2"',
  );
  assert.throws(() => composeLayout(layout, conflictingViewport), /conflicting <meta viewport>/);
});

test('layout validation errors identify the page and layout source paths', async (t) => {
  const root = await makeProject(t);
  await writeFile(
    path.join(root, 'src', 'pages', '_layout.html'),
    layout.replace('<!-- vjs:head -->', '<!-- vjs:hed -->\n  <!-- vjs:head -->'),
  );
  await assert.rejects(
    checkSite(root),
    /Could not compose index\.html with _layout\.html: Unknown layout marker/,
  );
  const compositionError = await checkSite(root).then(() => null, (error) => error);
  assert.equal(compositionError.code, 'LAYOUT_COMPOSITION');
  assert.deepEqual(compositionError.context, { pageSource: 'index.html', layoutSource: '_layout.html' });
  assert.ok(compositionError.cause instanceof Error, 'the parser/composition cause is retained');
});

test('without a layout, build preserves source HTML and emits a built-in 404 page', async (t) => {
  const root = await makeProject(t, { withLayout: false, customNotFound: false });
  const source = await readFile(path.join(root, 'src', 'pages', 'about', 'index.html'), 'utf8');
  const { outputDirectory } = await buildSite(root);
  const output = await readFile(path.join(outputDirectory, 'about', 'index.html'), 'utf8');
  const notFound = await readFile(path.join(outputDirectory, '404.html'), 'utf8');
  assert.equal(output, source);
  assert.match(notFound, /<title>Page not found<\/title>/);
});

test('build writes clean URLs as directory indexes, copies assets, and emits a 404 page', async (t) => {
  const root = await makeProject(t);
  const { manifest, outputDirectory } = await buildSite(root);
  const home = await readFile(path.join(outputDirectory, 'index.html'), 'utf8');
  const about = await readFile(path.join(outputDirectory, 'about', 'index.html'), 'utf8');
  const notFound = await readFile(path.join(outputDirectory, '404.html'), 'utf8');
  const css = await readFile(path.join(outputDirectory, 'assets', 'site.css'), 'utf8');

  assert.equal(manifest.routes.length, 2);
  assert.match(home, /<h1>Home page<\/h1>/);
  assert.match(about, /<h1>About page<\/h1>/);
  assert.match(about, /<header>Shared header<\/header>/);
  assert.match(notFound, /<h1>Custom not found<\/h1>/);
  assert.equal(css, 'body { color: #123; }');
});

test('failed builds leave the previous output intact and release the build lock', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output, { recursive: true });
  await writeFile(path.join(output, 'previous-build.txt'), 'keep this until the next build succeeds');
  await writeFile(path.join(root, 'src', 'pages', '_layout.html'), '<!doctype html><html><head></head><body></body></html>');

  await assert.rejects(buildSite(root), /vjs:head/);
  assert.equal(await readFile(path.join(output, 'previous-build.txt'), 'utf8'), 'keep this until the next build succeeds');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('refuses symlink and non-directory build outputs without damaging them and recovers cleanly', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const target = path.join(root, 'preserved-site');
  await mkdir(target);
  await writeFile(path.join(target, 'current.txt'), 'preserve symlink target');
  await symlink(target, output, 'junction');

  await assert.rejects(buildSite(root), /cannot pass through symbolic link dist/);
  assert.ok((await lstat(output)).isSymbolicLink());
  assert.equal(await readFile(path.join(target, 'current.txt'), 'utf8'), 'preserve symlink target');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });

  await rm(output);
  await writeFile(output, 'preserve non-directory output');
  await assert.rejects(buildSite(root), /must point to a directory, but dist is a file/);
  assert.equal(await readFile(output, 'utf8'), 'preserve non-directory output');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });

  await rm(output);
  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('leaves the existing output intact when its backup rename fails', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'unchanged before backup');

  const result = runBuildWithInjectedFsFailure(root, { backupMove: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Could not move current build output .* to backup .*Injected rename failure.*EIO/);
  assert.doesNotMatch(result.stderr, /at replaceOutput/);
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'unchanged before backup');
  assert.deepEqual((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-backup-') || (name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-'))),
  []);
  await assert.rejects(lstat(lock), { code: 'ENOENT' });

  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('cleans staging and permits retry after promotion failure without an existing output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');

  const result = runBuildWithInjectedFsFailure(root, { promotion: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Injected rename failure/);
  await assert.rejects(lstat(output), { code: 'ENOENT' });
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  assert.deepEqual((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-backup-') || (name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-'))),
  []);

  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('restores the previous output after an injected promotion rename failure', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'known-good output');

  const result = runBuildWithInjectedFsFailure(root, { promotion: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Injected rename failure/);
  assert.match(result.stderr, /EIO/);
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'known-good output');
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  assert.deepEqual((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-backup-') || name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-')),
  []);

  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('retains the previous build at a reported recovery path when rollback also fails', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'recoverable previous output');

  const result = runBuildWithInjectedFsFailure(root, { promotion: true, rollback: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Could not promote the new build or restore the previous output/);
  const backups = (await readdir(root)).filter((name) => name.startsWith('.vjsrouter-backup-'));
  assert.equal(backups.length, 1, 'exactly one recoverable previous-output backup should remain');
  const backup = path.join(root, backups[0]);
  assert.equal(await readFile(path.join(backup, 'previous.txt'), 'utf8'), 'recoverable previous output');
  assert.ok(result.stderr.includes(backup), 'the diagnostic must include the exact recovery path');
  await assert.rejects(lstat(output), { code: 'ENOENT' });
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  assert.equal((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-')).length, 0);

  await rename(backup, output);
  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('reports backup-cleanup failure while keeping the new output active and the old output recoverable', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'recoverable old output');

  const result = runBuildWithInjectedFsFailure(root, { backupCleanup: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /new build is active .*previous-output backup could not be removed/);
  const backups = (await readdir(root)).filter((name) => name.startsWith('.vjsrouter-backup-'));
  assert.equal(backups.length, 1);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
  assert.equal(await readFile(path.join(root, backups[0], 'previous.txt'), 'utf8'), 'recoverable old output');
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  assert.equal((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-')).length, 0);

  await rm(path.join(root, backups[0]), { recursive: true });
  await buildSite(root);
});

test('does not move output when promotion recovery metadata cannot be recorded', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'keep until recovery plan is durable');

  const result = runBuildWithInjectedFsFailure(root, { failRecoveryMetadata: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Injected recovery-metadata write failure/);
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'keep until recovery plan is durable');
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  assert.deepEqual((await readdir(root)).filter((name) =>
    name.startsWith('.vjsrouter-backup-') || (name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-'))),
  []);

  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('records recoverable paths for abrupt exits before and after output promotion', async (t) => {
  const beforePromotionRoot = await makeProject(t);
  const beforeOutput = path.join(beforePromotionRoot, 'dist');
  const beforeLock = path.join(beforePromotionRoot, '.vjsrouter-build-lock-dist');
  await mkdir(beforeOutput);
  await writeFile(path.join(beforeOutput, 'previous.txt'), 'previous output before crash');

  const beforeCrash = runBuildWithInjectedFsFailure(beforePromotionRoot, { crashAfterBackupMove: true });
  assert.ifError(beforeCrash.error);
  assert.equal(beforeCrash.status, 86);
  const beforeTransaction = JSON.parse(await readFile(path.join(beforeLock, 'transaction.json'), 'utf8'));
  assert.equal(beforeTransaction.phase, 'promotion-prepared');
  assert.equal(canonicalTestPath(beforeTransaction.outputDirectory), canonicalTestPath(beforeOutput));
  assert.equal(beforeTransaction.previousOutputExists, true);
  assert.ok((await readFile(path.join(beforeTransaction.stagingDirectory, 'index.html'), 'utf8')).includes('Home page'));
  assert.equal(await readFile(path.join(beforeTransaction.backupDirectory, 'previous.txt'), 'utf8'), 'previous output before crash');
  await assert.rejects(lstat(beforeOutput), { code: 'ENOENT' });

  const blockedBeforeRecovery = await buildSite(beforePromotionRoot).then(() => null, (error) => error);
  assert.ok(blockedBeforeRecovery instanceof Error);
  assert.match(blockedBeforeRecovery.message, /interrupted lock/);
  assert.ok(blockedBeforeRecovery.message.includes(beforeTransaction.stagingDirectory));
  assert.ok(blockedBeforeRecovery.message.includes(beforeTransaction.backupDirectory));
  await rename(beforeTransaction.backupDirectory, beforeOutput);
  await rm(beforeTransaction.stagingDirectory, { recursive: true, force: true });
  await rm(beforeLock, { recursive: true });
  await buildSite(beforePromotionRoot);
  assert.match(await readFile(path.join(beforeOutput, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);

  const afterPromotionRoot = await makeProject(t);
  const afterOutput = path.join(afterPromotionRoot, 'dist');
  const afterLock = path.join(afterPromotionRoot, '.vjsrouter-build-lock-dist');
  await mkdir(afterOutput);
  await writeFile(path.join(afterOutput, 'previous.txt'), 'previous output after crash');

  const afterCrash = runBuildWithInjectedFsFailure(afterPromotionRoot, { crashAfterPromotion: true });
  assert.ifError(afterCrash.error);
  assert.equal(afterCrash.status, 87);
  const afterTransaction = JSON.parse(await readFile(path.join(afterLock, 'transaction.json'), 'utf8'));
  assert.equal(canonicalTestPath(afterTransaction.outputDirectory), canonicalTestPath(afterOutput));
  assert.equal(await readFile(path.join(afterOutput, 'index.html'), 'utf8').then((html) => html.includes('Home page')), true);
  assert.equal(await readFile(path.join(afterTransaction.backupDirectory, 'previous.txt'), 'utf8'), 'previous output after crash');
  await assert.rejects(lstat(afterTransaction.stagingDirectory), { code: 'ENOENT' });

  const blockedAfterRecovery = await buildSite(afterPromotionRoot).then(() => null, (error) => error);
  assert.ok(blockedAfterRecovery instanceof Error);
  assert.match(blockedAfterRecovery.message, /interrupted lock/);
  assert.ok(blockedAfterRecovery.message.includes(afterTransaction.backupDirectory));
  assert.match(await readFile(path.join(afterOutput, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/,
    'refusing the stale lock must not modify an already-promoted output');
  await rm(afterTransaction.backupDirectory, { recursive: true });
  await rm(afterLock, { recursive: true });
  await buildSite(afterPromotionRoot);
  assert.match(await readFile(path.join(afterOutput, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('serializes overlapping builds targeting the same output directory', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const results = await Promise.allSettled([buildSite(root), buildSite(root)]);

  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  const rejected = results.find(({ status }) => status === 'rejected');
  assert.ok(rejected && rejected.status === 'rejected');
  assert.match(rejected.reason.message, /already running or left an interrupted lock/);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('refuses a pre-existing build lock without touching the current output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'current.txt'), 'keep existing output');
  await mkdir(lock);
  await writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: 123, startedAt: 'interrupted' }));

  const lockError = await buildSite(root).then(() => null, (error) => error);
  assert.ok(lockError instanceof Error);
  assert.match(lockError.message, /If no build is active, remove that lock directory and retry/);
  assert.equal(lockError.code, 'BUILD_LOCKED');
  assert.deepEqual(lockError.context, { outputDirectory: output, lockDirectory: lock });
  assert.equal(await readFile(path.join(output, 'current.txt'), 'utf8'), 'keep existing output');
  assert.equal(await readFile(path.join(lock, 'owner.json'), 'utf8'), JSON.stringify({ pid: 123, startedAt: 'interrupted' }));
});

test('inspects interrupted build state and safely restores a missing previous output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const backup = path.join(root, '.vjsrouter-backup-00000000-0000-4000-8000-000000000001');
  const staging = path.join(root, '.vjsrouter-build-recovery-test');
  await mkdir(lock);
  await mkdir(backup);
  await mkdir(staging);
  await writeFile(path.join(backup, 'previous.txt'), 'previous known-good output');
  await writeFile(path.join(staging, 'index.html'), 'incomplete candidate output');
  await writeFile(path.join(lock, 'transaction.json'), JSON.stringify({
    phase: 'promotion-prepared',
    outputDirectory: recoveryMetadataPath(output),
    stagingDirectory: recoveryMetadataPath(staging),
    backupDirectory: recoveryMetadataPath(backup),
    previousOutputExists: true,
  }));

  const inspected = runCli(root, ['recover']);
  assert.ifError(inspected.error);
  assert.equal(inspected.status, 0, inspected.stderr);
  assert.match(inspected.stdout, /Configured output: .*missing/);
  assert.match(inspected.stdout, /--restore-previous --confirm-no-build/);
  await assert.rejects(lstat(output), { code: 'ENOENT' });
  await readFile(path.join(backup, 'previous.txt'), 'utf8');
  await readFile(path.join(staging, 'index.html'), 'utf8');
  await readFile(path.join(lock, 'transaction.json'), 'utf8');

  const unconfirmed = runCli(root, ['recover', '--restore-previous']);
  assert.ifError(unconfirmed.error);
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /--confirm-no-build/);
  await assert.rejects(lstat(output), { code: 'ENOENT' });

  const restored = runCli(root, ['recover', '--restore-previous', '--confirm-no-build']);
  assert.ifError(restored.error);
  assert.equal(restored.status, 0, restored.stderr);
  assert.match(restored.stdout, /Restored the previous output/);
  assert.match(restored.stdout, /\.vjsrouter-recovered-lock-/);
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'previous known-good output');
  await assert.rejects(lstat(backup), { code: 'ENOENT' });
  await readFile(path.join(staging, 'index.html'), 'utf8');
  await assert.rejects(lstat(lock), { code: 'ENOENT' });

  await buildSite(root);
  assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /<h1>Home page<\/h1>/);
});

test('keeps current output and archives stale lock metadata without deleting backup or staging trees', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const backup = path.join(root, '.vjsrouter-backup-00000000-0000-4000-8000-000000000002');
  const staging = path.join(root, '.vjsrouter-build-recovery-test');
  await mkdir(output);
  await mkdir(lock);
  await mkdir(backup);
  await mkdir(staging);
  await writeFile(path.join(output, 'current.txt'), 'current output');
  await writeFile(path.join(backup, 'previous.txt'), 'previous output');
  await writeFile(path.join(staging, 'candidate.txt'), 'staged output');
  await writeFile(path.join(lock, 'transaction.json'), JSON.stringify({
    phase: 'promotion-prepared',
    outputDirectory: recoveryMetadataPath(output),
    stagingDirectory: recoveryMetadataPath(staging),
    backupDirectory: recoveryMetadataPath(backup),
    previousOutputExists: true,
  }));

  const refusedRestore = runCli(root, ['recover', '--restore-previous', '--confirm-no-build']);
  assert.ifError(refusedRestore.error);
  assert.equal(refusedRestore.status, 1);
  assert.match(refusedRestore.stderr, /refusing to overwrite it/);
  assert.equal(await readFile(path.join(output, 'current.txt'), 'utf8'), 'current output');
  await readFile(path.join(backup, 'previous.txt'), 'utf8');
  await readFile(path.join(staging, 'candidate.txt'), 'utf8');
  await readFile(path.join(lock, 'transaction.json'), 'utf8');

  const kept = runCli(root, ['recover', '--keep-current', '--confirm-no-build']);
  assert.ifError(kept.error);
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /Kept the current output/);
  assert.equal(await readFile(path.join(output, 'current.txt'), 'utf8'), 'current output');
  await readFile(path.join(backup, 'previous.txt'), 'utf8');
  await readFile(path.join(staging, 'candidate.txt'), 'utf8');
  await assert.rejects(lstat(lock), { code: 'ENOENT' });
  const archiveMatch = kept.stdout.match(/Archived the lock metadata at (.+);/);
  assert.ok(archiveMatch?.[1]);
  await readFile(path.join(archiveMatch[1], 'transaction.json'), 'utf8');
});

test('refuses unsafe recovery metadata without changing lock or output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await mkdir(lock);
  await writeFile(path.join(output, 'current.txt'), 'preserve current output');
  await writeFile(path.join(lock, 'transaction.json'), JSON.stringify({
    phase: 'promotion-prepared',
    outputDirectory: recoveryMetadataPath(output),
    stagingDirectory: path.join(path.dirname(recoveryMetadataPath(root)), 'outside-staging'),
    backupDirectory: recoveryMetadataPath(path.join(root, '.vjsrouter-backup-00000000-0000-4000-8000-000000000003')),
    previousOutputExists: true,
  }));

  const refused = runCli(root, ['recover', '--keep-current', '--confirm-no-build']);
  assert.ifError(refused.error);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /paths outside the configured output transaction/);
  assert.equal(await readFile(path.join(output, 'current.txt'), 'utf8'), 'preserve current output');
  await readFile(path.join(lock, 'transaction.json'), 'utf8');
});

test('classifies read denials during captured page and asset fingerprint verification', async (t) => {
  const originalLstat = fsPromises.lstat;
  try {
    for (const scenario of [
      { kind: 'page', relativePath: 'pages/index.html', role: 'page', operation: 'verify-render' },
      { kind: 'asset', relativePath: 'public/assets/site.css', role: 'public-asset', operation: 'verify-copy' },
    ]) {
      const root = await makeProject(t);
      const output = path.join(root, 'dist');
      const lock = path.join(root, '.vjsrouter-build-lock-dist');
      const sourcePath = path.join(root, scenario.kind === 'page' ? 'src/pages/index.html' : 'public/assets/site.css');
      await mkdir(output);
      await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
      let sourceStats = 0;
      const injected = Object.assign(new Error(`Injected ${scenario.kind} verification denial`), { code: 'EACCES' });
      fsPromises.lstat = async (target, ...args) => {
        if (path.resolve(target) === sourcePath && ++sourceStats === 3) throw injected;
        return originalLstat(target, ...args);
      };
      syncBuiltinESMExports();

      const error = await buildSite(root).then(() => null, (caught) => caught);
      assert.ok(error instanceof Error);
      assert.match(error.message, /Could not read/);
      assert.equal(error.code, 'PROJECT_READ_FAILED');
      assert.deepEqual(error.context, {
        source: scenario.relativePath, role: scenario.role, operation: scenario.operation,
      });
      assert.equal(error.cause, injected);
      assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
      await assert.rejects(originalLstat(lock), { code: 'ENOENT' });
    }
  } finally {
    fsPromises.lstat = originalLstat;
    syncBuiltinESMExports();
  }
});

test('preserves filesystem read failures discovered during final snapshot validation', async (t) => {
  const root = await makeProject(t);
  const pagesDirectory = path.join(root, 'src', 'pages');
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
  const originalReaddir = fsPromises.readdir;
  let pageScans = 0;
  const injected = Object.assign(new Error('Injected final page-tree read denial'), { code: 'EACCES' });
  try {
    fsPromises.readdir = async (directory, ...args) => {
      if (path.resolve(directory) === pagesDirectory && ++pageScans === 2) throw injected;
      return originalReaddir(directory, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not read pages-directory/);
    assert.equal(error.code, 'PROJECT_READ_FAILED');
    assert.deepEqual(error.context, { path: pagesDirectory, role: 'pages-directory' });
    assert.equal(error.cause, injected);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.readdir = originalReaddir;
    syncBuiltinESMExports();
  }
});

test('classifies page capture and CSS check read failures separately from invalid content', async (t) => {
  const originalReadFile = fsPromises.readFile;
  try {
    const buildRoot = await makeProject(t);
    const output = path.join(buildRoot, 'dist');
    await mkdir(output);
    await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
    const pagePath = path.join(buildRoot, 'src', 'pages', 'index.html');
    const pageFailure = Object.assign(new Error('Injected page capture denial'), { code: 'EACCES', path: pagePath });
    fsPromises.readFile = async (target, ...args) => {
      if (path.resolve(target) === pagePath) throw pageFailure;
      return originalReadFile(target, ...args);
    };
    syncBuiltinESMExports();

    const pageError = await buildSite(buildRoot).then(() => null, (caught) => caught);
    assert.ok(pageError instanceof Error);
    assert.match(pageError.message, /Could not read page source pages\/index\.html during read-for-render/);
    assert.equal(pageError.code, 'PROJECT_READ_FAILED');
    assert.deepEqual(pageError.context, {
      source: 'pages/index.html', role: 'page', operation: 'read-for-render',
    });
    assert.equal(pageError.cause, pageFailure);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');

    const cssRoot = await makeProject(t);
    await writeFile(path.join(cssRoot, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/docs/' }));
    const cssPath = path.join(cssRoot, 'public', 'assets', 'site.css');
    const cssFailure = Object.assign(new Error('Injected check CSS denial'), { code: 'EACCES', path: cssPath });
    fsPromises.readFile = async (target, ...args) => {
      if (path.resolve(target) === cssPath) throw cssFailure;
      return originalReadFile(target, ...args);
    };
    syncBuiltinESMExports();

    const cssError = await checkSite(cssRoot).then(() => null, (caught) => caught);
    assert.ok(cssError instanceof Error);
    assert.match(cssError.message, /Could not read public asset public\/assets\/site\.css during check-css/);
    assert.equal(cssError.code, 'PROJECT_READ_FAILED');
    assert.deepEqual(cssError.context, {
      source: 'public/assets/site.css', role: 'public-asset', operation: 'check-css',
    });
    assert.equal(cssError.cause, cssFailure);
  } finally {
    fsPromises.readFile = originalReadFile;
    syncBuiltinESMExports();
  }
});

test('classifies output-parent and staging-directory setup failures with causes', async (t) => {
  const originalMkdir = fsPromises.mkdir;
  const originalMkdtemp = fsPromises.mkdtemp;
  try {
    for (const scenario of ['output-parent', 'staging']) {
      const root = await makeProject(t);
      const output = path.join(root, 'dist');
      const lock = path.join(root, '.vjsrouter-build-lock-dist');
      await mkdir(output);
      await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
      const injected = Object.assign(new Error(`Injected ${scenario} setup failure`), { code: 'EACCES' });

      fsPromises.mkdir = async (target, ...args) => {
        if (scenario === 'output-parent' && path.resolve(target) === root) throw injected;
        return originalMkdir(target, ...args);
      };
      fsPromises.mkdtemp = async (prefix, ...args) => {
        if (scenario === 'staging') throw injected;
        return originalMkdtemp(prefix, ...args);
      };
      syncBuiltinESMExports();

      const error = await buildSite(root).then(() => null, (caught) => caught);
      assert.ok(error instanceof Error);
      assert.match(error.message, /Could not (prepare build output directory|create build staging directory)/);
      assert.equal(error.code, 'BUILD_FAILED');
      assert.deepEqual(error.context, {
        outputDirectory: output,
        outputParent: root,
        operation: scenario === 'output-parent' ? 'prepare-output-parent' : 'create-staging',
      });
      assert.equal(error.cause, injected);
      assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
      await assert.rejects(lstat(lock), { code: 'ENOENT' });
    }
  } finally {
    fsPromises.mkdir = originalMkdir;
    fsPromises.mkdtemp = originalMkdtemp;
    syncBuiltinESMExports();
  }
});

test('preserves nested build, staging-cleanup, and lock-cleanup failures with recovery paths', async (t) => {
  const originalRm = fsPromises.rm;
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'keep old output during failed cleanup');
  await writeFile(path.join(root, 'src', 'pages', 'index.html'), '<h1>invalid source');
  const stagingFailure = Object.assign(new Error('Injected staging cleanup denial'), { code: 'EACCES' });
  const lockFailure = Object.assign(new Error('Injected build-lock cleanup denial'), { code: 'EIO' });
  try {
    fsPromises.rm = async (target, ...args) => {
      const absoluteTarget = path.resolve(target);
      const basename = path.basename(absoluteTarget);
      if (absoluteTarget === lock) throw lockFailure;
      if (basename.startsWith('.vjsrouter-build-') && !basename.startsWith('.vjsrouter-build-lock-')) {
        throw stagingFailure;
      }
      return originalRm(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.equal(error.code, 'BUILD_FAILED');
    assert.equal(error.context.operation, 'cleanup-lock');
    assert.equal(error.context.lockDirectory, lock);
    assert.ok(error.cause instanceof AggregateError);
    assert.equal(error.cause.errors[1], lockFailure);
    const stagingError = error.cause.errors[0];
    assert.equal(stagingError.code, 'BUILD_FAILED');
    assert.equal(stagingError.context.operation, 'cleanup-staging');
    assert.ok(stagingError.cause instanceof AggregateError);
    assert.equal(stagingError.cause.errors[1], stagingFailure);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'keep old output during failed cleanup');
    await lstat(lock);
    const stagingNames = (await readdir(root)).filter((name) =>
      name.startsWith('.vjsrouter-build-') && !name.startsWith('.vjsrouter-build-lock-'));
    assert.equal(stagingNames.length, 1);
    await originalRm(path.join(root, stagingNames[0]), { recursive: true, force: true });
    await originalRm(lock, { recursive: true, force: true });
  } finally {
    fsPromises.rm = originalRm;
    syncBuiltinESMExports();
  }
});

test('reports lock-cleanup failure after successful promotion while preserving the new output', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  const originalRm = fsPromises.rm;
  const injected = Object.assign(new Error('Injected lock cleanup denial'), { code: 'EACCES' });
  try {
    fsPromises.rm = async (target, ...args) => {
      if (path.resolve(target) === lock) throw injected;
      return originalRm(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /build output may be complete, but its lock could not be removed/);
    assert.equal(error.code, 'BUILD_FAILED');
    assert.deepEqual(error.context, {
      outputDirectory: output, lockDirectory: lock, operation: 'cleanup-lock',
    });
    assert.equal(error.cause, injected);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /Home page/);
    await lstat(lock);
    await originalRm(lock, { recursive: true, force: true });
  } finally {
    fsPromises.rm = originalRm;
    syncBuiltinESMExports();
  }
  await buildSite(root);
});

test('classifies build-lock metadata write failures after cleaning the incomplete lock', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalWriteFile = fsPromises.writeFile;
  const injected = Object.assign(new Error('Injected owner metadata failure'), { code: 'EIO' });
  try {
    fsPromises.writeFile = async (target, ...args) => {
      if (path.basename(path.resolve(target)) === 'owner.json' && path.dirname(path.resolve(target)) === lock) {
        throw injected;
      }
      return originalWriteFile(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not write build lock metadata/);
    assert.equal(error.code, 'BUILD_FAILED');
    assert.deepEqual(error.context, {
      outputDirectory: output, lockDirectory: lock, operation: 'write-lock-metadata',
    });
    assert.equal(error.cause, injected);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.writeFile = originalWriteFile;
    syncBuiltinESMExports();
  }
});

test('retains both metadata and cleanup causes when an incomplete build lock cannot be removed', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalWriteFile = fsPromises.writeFile;
  const originalRm = fsPromises.rm;
  const writeFailure = Object.assign(new Error('Injected owner metadata failure'), { code: 'EIO' });
  const cleanupFailure = Object.assign(new Error('Injected incomplete-lock cleanup failure'), { code: 'EACCES' });
  try {
    fsPromises.writeFile = async (target, ...args) => {
      if (path.basename(path.resolve(target)) === 'owner.json' && path.dirname(path.resolve(target)) === lock) {
        throw writeFailure;
      }
      return originalWriteFile(target, ...args);
    };
    fsPromises.rm = async (target, ...args) => {
      if (path.resolve(target) === lock) throw cleanupFailure;
      return originalRm(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not write lock metadata or clean up the incomplete build lock/);
    assert.equal(error.code, 'BUILD_FAILED');
    assert.deepEqual(error.context, {
      outputDirectory: output, lockDirectory: lock, operation: 'cleanup-incomplete-lock',
    });
    assert.ok(error.cause instanceof AggregateError);
    assert.deepEqual(error.cause.errors, [writeFailure, cleanupFailure]);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await lstat(lock);
  } finally {
    fsPromises.writeFile = originalWriteFile;
    fsPromises.rm = originalRm;
    syncBuiltinESMExports();
    await rm(lock, { recursive: true, force: true });
  }
});

test('classifies public asset access failures with path, operation, and original cause', async (t) => {
  const originalLstat = fsPromises.lstat;
  const originalReadFile = fsPromises.readFile;
  const originalCreateReadStream = fs.createReadStream;
  try {
    for (const scenario of [
      { kind: 'stat', operation: 'read-for-copy' },
      { kind: 'css-read', basePath: '/docs/', operation: 'copy' },
      { kind: 'stream-read', operation: 'copy' },
    ]) {
      const root = await makeProject(t);
      const assetPath = path.join(root, 'public', 'assets', 'site.css');
      const output = path.join(root, 'dist');
      const lock = path.join(root, '.vjsrouter-build-lock-dist');
      await mkdir(output);
      await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
      if (scenario.basePath) {
        await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath: scenario.basePath }));
      }
      const injected = Object.assign(new Error(`Injected ${scenario.kind} denial`), { code: 'EACCES', path: assetPath });

      fsPromises.lstat = async (target, ...args) => {
        if (scenario.kind === 'stat' && path.resolve(target) === assetPath) throw injected;
        return originalLstat(target, ...args);
      };
      fsPromises.readFile = async (target, ...args) => {
        if (scenario.kind === 'css-read' && path.resolve(target) === assetPath) throw injected;
        return originalReadFile(target, ...args);
      };
      fs.createReadStream = (target, ...args) => {
        if (scenario.kind === 'stream-read' && path.resolve(target) === assetPath) {
          return new Readable({ read() { this.destroy(injected); } });
        }
        return originalCreateReadStream(target, ...args);
      };
      syncBuiltinESMExports();

      const error = await buildSite(root).then(() => null, (caught) => caught);
      assert.ok(error instanceof Error);
      assert.match(error.message, /Could not read public asset public\/assets\/site\.css/);
      assert.equal(error.code, 'PROJECT_READ_FAILED');
      assert.deepEqual(error.context, {
        source: 'public/assets/site.css', role: 'public-asset', operation: scenario.operation,
      });
      assert.equal(error.cause, injected);
      assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
      await assert.rejects(lstat(lock), { code: 'ENOENT' });
    }
  } finally {
    fsPromises.lstat = originalLstat;
    fsPromises.readFile = originalReadFile;
    fs.createReadStream = originalCreateReadStream;
    syncBuiltinESMExports();
  }
});

test('classifies staged output write failures and preserves the prior build', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalWriteFile = fsPromises.writeFile;
  const injected = Object.assign(new Error('Injected staging write failure'), { code: 'EIO' });
  try {
    fsPromises.writeFile = async (target, ...args) => {
      const absoluteTarget = path.resolve(target);
      if (absoluteTarget.includes(`${path.sep}.vjsrouter-build-`) && path.basename(absoluteTarget) === 'index.html') {
        throw injected;
      }
      return originalWriteFile(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not write staged build output index\.html: Injected staging write failure \(EIO\)/);
    assert.equal(error.code, 'BUILD_FAILED');
    const stagingDirectory = error.context.stagingDirectory;
    assert.deepEqual(error.context, {
      stagingDirectory,
      outputPath: 'index.html',
      operation: 'write-staging',
    });
    assert.equal(typeof stagingDirectory, 'string');
    assert.ok(path.basename(stagingDirectory).startsWith('.vjsrouter-build-'));
    assert.equal(error.cause, injected);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.writeFile = originalWriteFile;
    syncBuiltinESMExports();
  }
});

test('classifies transformed public-asset write failures and preserves the prior build', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');
  await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/docs/' }));

  const originalWriteFile = fsPromises.writeFile;
  const injected = Object.assign(new Error('Injected CSS staging write failure'), { code: 'EIO' });
  try {
    fsPromises.writeFile = async (target, ...args) => {
      const absoluteTarget = path.resolve(target);
      if (absoluteTarget.includes(`${path.sep}.vjsrouter-build-`) && path.basename(absoluteTarget) === 'site.css') {
        throw injected;
      }
      return originalWriteFile(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not write staged build output assets\/site\.css: Injected CSS staging write failure \(EIO\)/);
    assert.equal(error.code, 'BUILD_FAILED');
    const stagingDirectory = error.context.stagingDirectory;
    assert.deepEqual(error.context, {
      stagingDirectory,
      outputPath: 'assets/site.css',
      operation: 'copy-public-asset',
    });
    assert.equal(typeof stagingDirectory, 'string');
    assert.ok(path.basename(stagingDirectory).startsWith('.vjsrouter-build-'));
    assert.equal(error.cause, injected);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.writeFile = originalWriteFile;
    syncBuiltinESMExports();
  }
});

test('classifies streamed public-asset output failures without replacing the prior build', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalCreateWriteStream = fs.createWriteStream;
  let injected;
  try {
    fs.createWriteStream = (target, ...args) => {
      const absoluteTarget = path.resolve(target);
      if (absoluteTarget.includes(`${path.sep}.vjsrouter-build-`) && path.basename(absoluteTarget) === 'site.css') {
        injected = Object.assign(new Error('Injected streamed asset write failure'), { code: 'EIO', path: absoluteTarget });
        return new Writable({
          write(_chunk, _encoding, callback) { callback(injected); },
        });
      }
      return originalCreateWriteStream(target, ...args);
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /Could not write staged build output assets\/site\.css: Injected streamed asset write failure \(EIO\)/);
    assert.equal(error.code, 'BUILD_FAILED');
    const stagingDirectory = error.context.stagingDirectory;
    assert.deepEqual(error.context, {
      stagingDirectory,
      outputPath: 'assets/site.css',
      operation: 'copy-public-asset',
    });
    assert.equal(typeof stagingDirectory, 'string');
    assert.ok(path.basename(stagingDirectory).startsWith('.vjsrouter-build-'));
    assert.equal(error.cause, injected);
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fs.createWriteStream = originalCreateWriteStream;
    syncBuiltinESMExports();
  }
});

test('classifies a page removed after discovery as a structured snapshot change', async (t) => {
  const root = await makeProject(t);
  const pagesDirectory = path.join(root, 'src', 'pages');
  const pagePath = path.join(pagesDirectory, 'index.html');
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalReaddir = fsPromises.readdir;
  try {
    fsPromises.readdir = async (directory, ...args) => {
      const entries = await originalReaddir(directory, ...args);
      if (path.resolve(directory) === pagesDirectory) await rm(pagePath);
      return entries;
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /no output was committed.*pages\/index\.html changed while being read/);
    assert.equal(error.code, 'BUILD_INPUT_CHANGED');
    assert.deepEqual(error.context, { path: 'pages/index.html', operation: 'read-for-render' });
    assert.equal(error.cause.code, 'ENOENT');
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.readdir = originalReaddir;
    syncBuiltinESMExports();
  }
});

test('classifies a public asset removed after discovery as a structured snapshot change', async (t) => {
  const root = await makeProject(t);
  const publicDirectory = path.join(root, 'public', 'assets');
  const assetPath = path.join(publicDirectory, 'site.css');
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'preserve previous output');

  const originalReaddir = fsPromises.readdir;
  try {
    fsPromises.readdir = async (directory, ...args) => {
      const entries = await originalReaddir(directory, ...args);
      if (path.resolve(directory) === publicDirectory) await rm(assetPath);
      return entries;
    };
    syncBuiltinESMExports();

    const error = await buildSite(root).then(() => null, (caught) => caught);
    assert.ok(error instanceof Error);
    assert.match(error.message, /public\/assets\/site\.css changed while it was being copied/);
    assert.equal(error.code, 'BUILD_INPUT_CHANGED');
    assert.deepEqual(error.context, { path: 'public/assets/site.css', operation: 'read-for-copy' });
    assert.equal(error.cause.code, 'ENOENT');
    assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'preserve previous output');
    await assert.rejects(lstat(lock), { code: 'ENOENT' });
  } finally {
    fsPromises.readdir = originalReaddir;
    syncBuiltinESMExports();
  }
});

test('aborts without replacing output when project inputs change during the build', async (t) => {
  const root = await makeProject(t);
  const output = path.join(root, 'dist');
  const lock = path.join(root, '.vjsrouter-build-lock-dist');
  await mkdir(output);
  await writeFile(path.join(output, 'previous.txt'), 'previous build stays active');
  await writeFile(path.join(root, 'public', 'large.bin'), Buffer.alloc(24 * 1024 * 1024, 0x5a));

  const waitForStagedHome = async () => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const entries = await readdir(root);
      for (const entry of entries) {
        if (!entry.startsWith('.vjsrouter-build-') || entry.startsWith('.vjsrouter-build-lock-')) continue;
        try {
          await readFile(path.join(root, entry, 'index.html'));
          return entry;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.fail('The build did not stage the root page before the large asset copy.');
  };
  const waitForStagedAsset = async (stagingName) => {
    const deadline = Date.now() + 10_000;
    const stagedAsset = path.join(root, stagingName, 'large.bin');
    while (Date.now() < deadline) {
      try {
        await lstat(stagedAsset);
        return;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    assert.fail('The build did not start staging the large public asset.');
  };

  const contentChangeBuild = buildSite(root).then(
    () => { throw new Error('Expected the changed page source to abort the build.'); },
    (error) => error,
  );
  await waitForStagedHome();
  await writeFile(
    path.join(root, 'src', 'pages', 'index.html'),
    page('Changed during build', '<h1>Changed during build</h1>'),
  );
  const contentChangeError = await contentChangeBuild;
  assert.match(contentChangeError.message, /no output was committed.*pages\/index\.html changed/);
  assert.equal(contentChangeError.code, 'BUILD_INPUT_CHANGED');
  assert.deepEqual(contentChangeError.context, { path: 'pages/index.html', operation: 'verify-render' });
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'previous build stays active');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });

  await writeFile(path.join(root, 'src', 'pages', 'index.html'), page('Home', '<h1>Home page</h1>'));
  const manifestChangeBuild = buildSite(root).then(
    () => { throw new Error('Expected the changed manifest to abort the build.'); },
    (error) => error,
  );
  await waitForStagedHome();
  const newRoute = path.join(root, 'src', 'pages', 'added-during-build');
  await mkdir(newRoute);
  await writeFile(path.join(newRoute, 'index.html'), page('Added', '<h1>Added during build</h1>'));
  const manifestChangeError = await manifestChangeBuild;
  assert.match(manifestChangeError.message, /stable project snapshot.*configuration, routes, or public assets changed/);
  assert.equal(manifestChangeError.code, 'BUILD_INPUT_CHANGED');
  assert.deepEqual(manifestChangeError.context, { operation: 'manifest-validation' });
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'previous build stays active');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });

  const assetChangeBuild = buildSite(root).then(
    () => { throw new Error('Expected the changed public asset to abort the build.'); },
    (error) => error,
  );
  const assetStaging = await waitForStagedHome();
  await waitForStagedAsset(assetStaging);
  await writeFile(path.join(root, 'public', 'large.bin'), 'changed public asset');
  const assetChangeError = await assetChangeBuild;
  assert.match(assetChangeError.message, /public\/large\.bin changed while it was being copied/);
  assert.equal(assetChangeError.code, 'BUILD_INPUT_CHANGED');
  assert.deepEqual(assetChangeError.context, { path: 'public/large.bin', operation: 'copy' });
  assert.equal(await readFile(path.join(output, 'previous.txt'), 'utf8'), 'previous build stays active');
  await assert.rejects(readFile(path.join(lock, 'owner.json')), { code: 'ENOENT' });
});

test('rejects output collisions between pages and public files', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'index.html'), '<!doctype html>');
  const collisionError = await checkSite(root).then(() => null, (error) => error);
  assert.ok(collisionError instanceof Error);
  assert.match(collisionError.message, /collide/);
  assert.equal(collisionError.code, 'BUILD_OUTPUT_CONFLICT');
  assert.deepEqual(collisionError.context, { outputPath: 'index.html', conflictWith: 'index.html' });
});

test('detects duplicate and parent output collisions case-insensitively', async (t) => {
  const duplicateRoot = await makeProject(t);
  await writeFile(path.join(duplicateRoot, 'public', 'INDEX.html'), 'case collision');
  const duplicateError = await checkSite(duplicateRoot).then(() => null, (error) => error);
  assert.equal(duplicateError?.code, 'BUILD_OUTPUT_CONFLICT');
  assert.deepEqual(duplicateError?.context, { outputPath: 'INDEX.html', conflictWith: 'index.html' });

  const parentRoot = await makeProject(t);
  await writeFile(path.join(parentRoot, 'public', 'About'), 'case-folded parent collision');
  const parentError = await checkSite(parentRoot).then(() => null, (error) => error);
  assert.equal(parentError?.code, 'BUILD_OUTPUT_CONFLICT');
  assert.deepEqual(parentError?.context, { outputPath: 'About', conflictWith: 'about/index.html' });
});

test('reserves the base-prefixed dev-server endpoint namespace from public assets', async (t) => {
  const root = await makeProject(t);
  const configPath = path.join(root, 'vjsrouter.config.json');
  await writeFile(configPath, JSON.stringify({ basePath: '/docs/' }));
  const reserved = path.join(root, 'public', 'docs', '__vjsrouter');
  await mkdir(reserved, { recursive: true });
  await writeFile(path.join(reserved, 'events'), 'public content');
  await assert.rejects(checkSite(root), /conflicts with file docs\/__vjsrouter/);
});

test('rejects file-versus-directory output collisions', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'public', 'about'), 'not a directory');
  await assert.rejects(checkSite(root), /conflicts with file/);
});

test('does not serve source files through symlinked directories replaced after discovery', async (t) => {
  const root = await makeProject(t);
  await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/docs/' }));
  const manifest = await checkSite(root);
  const externalRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-external-'));
  t.after(() => rm(externalRoot, { recursive: true, force: true }));
  const externalPages = path.join(externalRoot, 'pages');
  const externalAssets = path.join(externalRoot, 'assets');
  await mkdir(externalPages);
  await mkdir(externalAssets);
  await writeFile(path.join(externalPages, 'index.html'), page('External secret', '<h1>EXTERNAL PAGE SECRET</h1>'));
  await writeFile(path.join(externalAssets, 'site.css'), '/* EXTERNAL ASSET SECRET */');

  const aboutDirectory = path.join(root, 'src', 'pages', 'about');
  await rm(aboutDirectory, { recursive: true });
  await symlink(externalPages, aboutDirectory, process.platform === 'win32' ? 'junction' : 'dir');
  const publicAssetsDirectory = path.join(root, 'public', 'assets');
  await rm(publicAssetsDirectory, { recursive: true });
  await symlink(externalAssets, publicAssetsDirectory, process.platform === 'win32' ? 'junction' : 'dir');

  const server = await startDevServer(new DevSiteState(manifest), { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const pageResponse = await fetch(`${base}/docs/about/`);
    assert.equal(pageResponse.status, 500);
    assert.doesNotMatch(await pageResponse.text(), /EXTERNAL PAGE SECRET/);

    const assetResponse = await fetch(`${base}/docs/assets/site.css`);
    assert.equal(assetResponse.status, 500);
    assert.doesNotMatch(await assetResponse.text(), /EXTERNAL ASSET SECRET/);
  } finally {
    console.error = originalConsoleError;
  }
});

test('serves pages, redirects, assets, 404s, and method errors from the shared manifest', async (t) => {
  const root = await makeProject(t);
  const largeAsset = Buffer.alloc(5 * 1024 * 1024, 0x6b);
  await writeFile(path.join(root, 'public', 'large.bin'), largeAsset);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const requestRawPath = (requestPath) => new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: address.port, path: requestPath }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('end', () => resolve({
        statusCode: response.statusCode,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    request.once('error', reject);
    request.end();
  });
  const requestWithBody = (method, requestPath, body) => new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: '127.0.0.1', port: address.port, path: requestPath, method }, (response) => {
      response.resume();
      response.once('end', () => resolve({
        statusCode: response.statusCode,
        connection: response.headers.connection,
      }));
    });
    request.once('error', reject);
    request.end(body);
  });

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeBody = await home.text();
  assert.match(homeBody, /<h1>Home page<\/h1>/);

  const encodedDevClient = await requestRawPath('/%5F%5Fvjsrouter/client.js');
  assert.equal(encodedDevClient.statusCode, 200, 'percent-encoded unreserved characters must resolve consistently for dev endpoints');
  assert.match(encodedDevClient.body, /new EventSource/);

  const head = await fetch(`${base}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(homeBody)));
  assert.equal(await head.text(), '');

  const badPath = await fetch(`${base}/bad%2Fsegment/`);
  assert.equal(badPath.status, 400);
  const oversizedTarget = await requestRawPath(`/${'a'.repeat(8 * 1024)}`);
  assert.equal(oversizedTarget.statusCode, 414);
  assert.match(oversizedTarget.body, /Request target too long/);

  assert.equal((await requestRawPath('/%2e%2e/assets/site.css')).statusCode, 400,
    'encoded dot segments must be rejected before URL normalization can route them to an asset');
  assert.equal((await requestRawPath('/%2e%2e/__vjsrouter/client.js')).statusCode, 400,
    'encoded dot segments must not alias the development client endpoint');

  const redirect = await fetch(`${base}/about?from=nav`, { redirect: 'manual' });
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.get('location'), '/about/?from=nav');

  const about = await fetch(`${base}/about/`);
  assert.equal(about.status, 200);
  assert.match(await about.text(), /<h1>About page<\/h1>/);

  const asset = await fetch(`${base}/assets/site.css`);
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal(await asset.text(), 'body { color: #123; }');

  const largeAssetHead = await fetch(`${base}/large.bin`, { method: 'HEAD' });
  assert.equal(largeAssetHead.status, 200);
  assert.equal(largeAssetHead.headers.get('content-length'), String(largeAsset.byteLength));
  assert.equal(await largeAssetHead.text(), '');
  const largeAssetResponse = await fetch(`${base}/large.bin`);
  assert.equal(largeAssetResponse.status, 200);
  assert.equal(largeAssetResponse.headers.get('content-length'), String(largeAsset.byteLength));
  assert.deepEqual(Buffer.from(await largeAssetResponse.arrayBuffer()), largeAsset);

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting to abort the streamed asset response.')), 3000);
    const finish = (error) => {
      clearTimeout(timeout);
      error ? reject(error) : resolve();
    };
    const request = httpRequest({ hostname: '127.0.0.1', port: address.port, path: '/large.bin' }, (response) => {
      response.once('error', () => {});
      response.once('data', () => {
        response.destroy();
        finish();
      });
    });
    request.once('error', (error) => {
      if (error.code === 'ECONNRESET') finish();
      else finish(error);
    });
    request.end();
  });
  assert.equal((await fetch(`${base}/`)).status, 200, 'an aborted asset client must not disrupt subsequent requests');

  const percentEncodedAsset = await requestRawPath('/assets/%73ite.css');
  assert.equal(percentEncodedAsset.statusCode, 200, 'percent-encoded unreserved path characters must resolve to the same asset');
  assert.equal(percentEncodedAsset.body, 'body { color: #123; }');
  assert.equal((await fetch(`${base}/assets/site.css/`)).status, 404,
    'a trailing slash must not turn an asset URL into an exact file match');

  const missing = await fetch(`${base}/missing/`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /Custom not found/);

  const getWithBody = await requestWithBody('GET', '/', 'unexpected request body');
  assert.equal(getWithBody.statusCode, 400);
  assert.equal(getWithBody.connection, 'close');
  const post = await requestWithBody('POST', '/', 'unsupported method body');
  assert.equal(post.statusCode, 405);
  assert.equal(post.connection, 'close');
});

test('development server bounds header size and configures request timeouts', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve) => server.close(() => resolve())));
  assert.equal(server.headersTimeout, 15_000);
  assert.equal(server.requestTimeout, 30_000);
  assert.equal(server.keepAliveTimeout, 5_000);
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  const socket = createConnection({ host: '127.0.0.1', port: address.port });
  t.after(() => socket.destroy());
  let rawResponse = '';
  const response = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for an oversized-header response.')), 5000);
    socket.on('data', (chunk) => { rawResponse += chunk.toString('latin1'); });
    socket.once('connect', () => {
      socket.write(`GET / HTTP/1.1\r\nHost: localhost\r\nX-Fill: ${'x'.repeat(17 * 1024)}\r\n\r\n`);
    });
    socket.once('end', () => {
      clearTimeout(timeout);
      resolve(rawResponse);
    });
    socket.once('error', (error) => {
      clearTimeout(timeout);
      if (rawResponse.length > 0) resolve(rawResponse);
      else reject(error);
    });
  });
  const rawResponseText = await response;
  assert.match(rawResponseText, /^HTTP\/1\.1 431 /);
});

test('development server drops TCP connections beyond its configured ceiling', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => server.close(() => resolve()));
  });
  const connect = () => new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port: address.port });
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
  const connectionCount = () => new Promise((resolve, reject) => {
    server.getConnections((error, count) => error ? reject(error) : resolve(count));
  });
  const waitForConnectionCount = async (expected) => {
    const deadline = Date.now() + 5_000;
    let count = 0;
    while (Date.now() < deadline) {
      count = await connectionCount();
      if (count === expected) return count;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Expected ${expected} accepted TCP connections, observed ${count}.`);
  };

  try {
    for (let index = 0; index < 256; index++) sockets.push(await connect());
    await waitForConnectionCount(256);

    const overflow = createConnection({ host: '127.0.0.1', port: address.port });
    sockets.push(overflow);
    overflow.on('error', () => {});
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The server did not drop the connection above its TCP ceiling.')), 5000);
      overflow.once('close', () => {
        clearTimeout(timeout);
        resolve();
      });
    });
    await waitForConnectionCount(256);
  } finally {
    for (const socket of sockets) socket.destroy();
  }
});

test('development server bounds active streamed requests with a retryable overload response', async (t) => {
  const root = await makeProject(t);
  const slowAssetPath = path.join(root, 'public', 'slow.bin');
  await writeFile(slowAssetPath, '');
  await truncate(slowAssetPath, 32 * 1024 * 1024);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const responses = [];
  const request = (requestPath) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Timed out opening ${requestPath}.`)), 5000);
    const client = httpRequest({
      hostname: '127.0.0.1',
      port: address.port,
      path: requestPath,
      agent: false,
    }, (response) => {
      clearTimeout(timeout);
      resolve(response);
    });
    client.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    client.end();
  });

  try {
    for (let index = 0; index < 64; index++) {
      const response = await request('/slow.bin');
      response.pause();
      responses.push(response);
      assert.equal(response.statusCode, 200);
    }
    const overload = await request('/');
    assert.equal(overload.statusCode, 503);
    assert.equal(overload.headers['retry-after'], '1');
    overload.resume();
  } finally {
    for (const response of responses) response.destroy();
  }
});

test('development server bounds concurrent event streams and advertises retry delay', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const openEventStream = () => new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: '127.0.0.1',
      port: address.port,
      path: '/__vjsrouter/events?version=0',
      agent: false,
    }, resolve);
    request.once('error', reject);
    request.end();
  });
  const streams = [];
  try {
    for (let index = 0; index < 64; index++) {
      const response = await openEventStream();
      assert.equal(response.statusCode, 200);
      streams.push(response);
    }
    const overflow = await openEventStream();
    assert.equal(overflow.statusCode, 503);
    assert.equal(overflow.headers['retry-after'], '5');
    overflow.resume();
  } finally {
    for (const stream of streams) stream.destroy();
  }
});

test('server close ends active event streams before waiting for connections', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  const server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
  let serverClosed = false;
  t.after(() => {
    if (serverClosed) return;
    server.closeAllConnections();
    return new Promise((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await fetch(`http://127.0.0.1:${address.port}/__vjsrouter/events?version=0`);
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const connected = await reader.read();
  assert.equal(connected.done, false);

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server close waited forever for its active event stream.')), 3000);
    server.close((error) => {
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    });
  });
  serverClosed = true;
  assert.equal((await reader.read()).done, true, 'closing the server must end the event response');
});

test('development state notifies every subscriber even when one throws', async (t) => {
  const root = await makeProject(t);
  const state = new DevSiteState(await checkSite(root));
  let laterSubscriberCalled = false;
  state.subscribe(() => { throw new Error('subscriber failed'); });
  state.subscribe(() => { laterSubscriberCalled = true; });

  assert.throws(() => state.update(state.manifest, null), AggregateError);
  assert.equal(state.version, 1);
  assert.equal(laterSubscriberCalled, true);
});

test('watcher isolates callback failures and continues processing later changes', async (t) => {
  const root = await makeProject(t);
  let updateCallbacks = 0;
  let resolveFirstCallbackError;
  const firstCallbackError = new Promise((resolve) => { resolveFirstCallbackError = resolve; });
  let resolveSecondUpdate;
  const secondUpdate = new Promise((resolve) => { resolveSecondUpdate = resolve; });
  const watcherErrors = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 20,
    reconciliationIntervalMs: 1000,
    onUpdate: (state) => {
      updateCallbacks++;
      if (updateCallbacks === 1) throw new Error('consumer update callback failed');
      if (updateCallbacks === 2) resolveSecondUpdate(state.version);
    },
    onError: (message) => {
      watcherErrors.push(message);
      if (message.includes('consumer update callback failed')) resolveFirstCallbackError(message);
    },
  });
  t.after(() => watcher.close());
  const waitWithTimeout = (promise, message) => {
    let timeout;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(message)), 10_000); }),
    ]).finally(() => clearTimeout(timeout));
  };

  await writeFile(path.join(root, 'public', 'first-change.txt'), 'first');
  const callbackError = await waitWithTimeout(firstCallbackError, 'Timed out waiting for callback error reporting.');
  assert.match(callbackError, /consumer update callback failed/);

  await writeFile(path.join(root, 'public', 'second-change.txt'), 'second');
  const version = await waitWithTimeout(secondUpdate, 'Watcher stopped refreshing after callback failure.');
  assert.ok(version >= 2);
  assert.ok(watcher.state.manifest.assets.some(({ source }) => source === 'second-change.txt'));
  assert.ok(watcherErrors.some((message) => message.includes('consumer update callback failed')));
});

test('closing from a state subscriber suppresses the remaining refresh callback', async (t) => {
  const root = await makeProject(t);
  let updateCallbacks = 0;
  let resolvePublished;
  const published = new Promise((resolve) => { resolvePublished = resolve; });
  const watcher = await startSiteWatcher(root, {
    debounceMs: 10,
    reconciliationIntervalMs: 1_000,
    onUpdate: () => { updateCallbacks++; },
  });
  t.after(() => watcher.close());
  watcher.state.subscribe(() => {
    watcher.close();
    resolvePublished(watcher.state.version);
  });

  await writeFile(path.join(root, 'public', 'close-during-update.txt'), 'latest state');
  let timeout;
  const version = await Promise.race([
    published,
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Watcher did not publish the state update.')), 8000); }),
  ]).finally(() => clearTimeout(timeout));
  assert.equal(version, 1);
  assert.ok(watcher.state.manifest.assets.some(({ source }) => source === 'close-during-update.txt'));
  assert.equal(updateCallbacks, 0, 'onUpdate must not run after a subscriber closes the watcher');
});

test('watcher retries failed fs.watch setup with bounded backoff and resumes updates', async (t) => {
  const root = await makeProject(t);
  const harness = startWatcherTestHarness(root, { VJSROUTER_TEST_WATCH_FAILURES: '4' });
  t.after(harness.stop);

  await harness.waitForOutput('TEST_WATCH_HARNESS_READY');
  await harness.waitForOutput('TEST_WATCH_SET_READY');
  assert.match(harness.output.stderr, /Could not watch/);
  assert.match(harness.output.stderr, /Injected fs\.watch startup failure/);

  await writeFile(path.join(root, 'public', 'retry-recovered.txt'), 'watch registration recovered');
  await harness.waitForOutput('TEST_STATE 1 valid');
  assert.match(harness.output.stdout, /retry-recovered\.txt/);

  await harness.stop();
  assert.equal(harness.child.exitCode, 0, harness.output.stderr);
});

test('watcher reconnects after an fs.watch runtime error and observes config changes again', async (t) => {
  const root = await makeProject(t);
  const harness = startWatcherTestHarness(root, {
    VJSROUTER_TEST_WATCH_RUNTIME_ERROR_PATH: root,
  });
  t.after(harness.stop);

  await harness.waitForOutput('TEST_WATCH_HARNESS_READY');
  await harness.waitForOutput('TEST_RUNTIME_WATCH_ERROR_INJECTED');
  await harness.waitForOutput('TEST_ROOT_WATCH_COUNT 2');
  assert.match(harness.output.stderr, /Stopped watching \.?: Injected fs\.watch runtime failure/);

  await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/resilient/' }));
  await harness.waitForOutput('valid /resilient/');
  assert.match(harness.output.stdout, /TEST_ROOT_WATCH_COUNT 2/);

  await harness.stop();
  assert.equal(harness.child.exitCode, 0, harness.output.stderr);
});

test('watcher reconciles a silently dropped public-directory event by polling filesystem state', async (t) => {
  const root = await makeProject(t);
  const publicDirectory = path.join(root, 'public');
  const harness = startWatcherTestHarness(root, {
    VJSROUTER_TEST_DROP_WATCH_EVENTS_PATHS: JSON.stringify([root, publicDirectory]),
    VJSROUTER_TEST_RECONCILIATION_INTERVAL_MS: '1000',
  });
  t.after(harness.stop);

  await harness.waitForOutput('TEST_WATCH_HARNESS_READY');
  await writeFile(path.join(publicDirectory, 'missed-event.txt'), 'polling found the change');
  await harness.waitForOutput('TEST_STATE 1 valid /');
  assert.match(harness.output.stdout, /missed-event\.txt/);

  await writeFile(path.join(publicDirectory, 'assets', 'site.css'), 'body { color: #456; }');
  await harness.waitForOutput('TEST_STATE 2 valid /');

  await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath: '/polled/' }));
  await harness.waitForOutput('TEST_STATE 3 valid /polled/');
  assert.equal(harness.output.stderr, '', 'silent native-event drops should recover without reporting watcher errors');

  await harness.stop();
  assert.equal(harness.child.exitCode, 0, harness.output.stderr);
});

test('bounds the filesystem reconciliation interval to keep polling resource use explicit', async (t) => {
  const root = await makeProject(t);
  await assert.rejects(startSiteWatcher(root, { reconciliationIntervalMs: 999 }), {
    name: 'RangeError',
    message: /integer from 1000 to 60000/,
  });
  await assert.rejects(startSiteWatcher(root, { reconciliationIntervalMs: 60_001 }), {
    name: 'RangeError',
    message: /integer from 1000 to 60000/,
  });
  await assert.rejects(startSiteWatcher(root, { reconciliationIntervalMs: 50.5 }), {
    name: 'RangeError',
    message: /integer from 1000 to 60000/,
  });
});

test('watcher rebinds when a configured directory is replaced at the same path', async (t) => {
  const root = await makeProject(t);
  const publicDirectory = path.join(root, 'public');
  const retiredDirectory = path.join(root, 'public-retired');
  const waiters = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 30,
    onUpdate: (state) => {
      const sources = new Set(state.manifest.assets.map(({ source }) => source));
      for (let index = waiters.length - 1; index >= 0; index--) {
        const waiter = waiters[index];
        if (!sources.has(waiter.source)) continue;
        waiters.splice(index, 1);
        clearTimeout(waiter.timeout);
        waiter.resolve(state);
      }
    },
  });
  t.after(() => watcher.close());
  const waitForAsset = (source) => new Promise((resolve, reject) => {
    const waiter = {
      source,
      resolve,
      timeout: setTimeout(() => {
        const index = waiters.indexOf(waiter);
        if (index !== -1) waiters.splice(index, 1);
        reject(new Error(`Watcher did not discover ${source}.`));
      }, 3000),
    };
    waiters.push(waiter);
  });

  const replacementUpdate = waitForAsset('replacement.txt');
  await rename(publicDirectory, retiredDirectory);
  await mkdir(publicDirectory);
  await writeFile(path.join(publicDirectory, 'replacement.txt'), 'new directory generation');
  const replaced = await replacementUpdate;
  assert.ok(replaced.manifest.assets.some(({ source }) => source === 'replacement.txt'));

  const postReplacementUpdate = waitForAsset('after-replacement.txt');
  await writeFile(path.join(publicDirectory, 'after-replacement.txt'), 'watch new inode');
  const afterReplacement = await postReplacementUpdate;
  assert.ok(afterReplacement.manifest.assets.some(({ source }) => source === 'after-replacement.txt'));
});

test('watcher recovers when the public directory disappears and later reappears', async (t) => {
  const root = await makeProject(t);
  const publicDirectory = path.join(root, 'public');
  const retiredDirectory = path.join(root, 'public-offline');
  let resolveState;
  let expectedState;
  const nextState = () => new Promise((resolve) => { resolveState = resolve; });
  let statePromise = nextState();
  const watcher = await startSiteWatcher(root, {
    debounceMs: 25,
    onUpdate(state) {
      if (expectedState && expectedState(state)) {
        expectedState = undefined;
        resolveState(state);
      }
    },
  });
  t.after(() => watcher.close());
  const waitWithTimeout = (promise, message) => {
    let timeout;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(message)), 3000); }),
    ]).finally(() => clearTimeout(timeout));
  };

  expectedState = (state) => state.error === null && state.manifest.assets.length === 0;
  const missingDirectoryState = statePromise;
  await rename(publicDirectory, retiredDirectory);
  const missing = await waitWithTimeout(missingDirectoryState, 'Watcher did not publish the missing public-directory state.');
  assert.equal(missing.manifest.assets.length, 0);

  statePromise = nextState();
  expectedState = (state) => state.error === null && state.manifest.assets.some(({ source }) => source === 'reappeared.txt');
  await mkdir(publicDirectory);
  await writeFile(path.join(publicDirectory, 'reappeared.txt'), 'public directory recovered');
  const recovered = await waitWithTimeout(statePromise, 'Watcher did not rediscover a reappeared public directory.');
  assert.ok(recovered.manifest.assets.some(({ source }) => source === 'reappeared.txt'));
  assert.equal(recovered.error, null);
});

test('watcher converges after rapid nested edits and close prevents later updates', async (t) => {
  const root = await makeProject(t);
  const finalAsset = path.join(root, 'public', 'burst', 'final.txt');
  const removedAsset = path.join(root, 'public', 'burst', 'discarded.txt');
  let updateCallbacks = 0;
  let resolveFinalUpdate;
  const finalUpdate = new Promise((resolve) => { resolveFinalUpdate = resolve; });
  const watcher = await startSiteWatcher(root, {
    debounceMs: 40,
    reconciliationIntervalMs: 1_000,
    onUpdate: (state) => {
      updateCallbacks++;
      const assets = state.manifest.assets.map(({ source }) => source);
      if (assets.includes('burst/final.txt') && !assets.includes('burst/discarded.txt')) {
        resolveFinalUpdate(state);
      }
    },
  });
  t.after(() => watcher.close());

  const burstDirectory = path.dirname(finalAsset);
  await mkdir(burstDirectory);
  await writeFile(removedAsset, 'remove me');
  const temporary = `${finalAsset}.tmp`;
  await writeFile(temporary, 'first generation');
  await rename(temporary, finalAsset);
  await writeFile(finalAsset, 'final generation');
  await rm(removedAsset);

  let timeout;
  const updated = await Promise.race([
    finalUpdate,
    new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Watcher did not converge to the final nested asset tree.')), 5000); }),
  ]).finally(() => clearTimeout(timeout));
  assert.equal(updated.error, null);
  assert.ok(updated.manifest.assets.some(({ source }) => source === 'burst/final.txt'));
  assert.ok(!updated.manifest.assets.some(({ source }) => source === 'burst/discarded.txt'));

  const callbacksAtClose = updateCallbacks;
  await writeFile(path.join(root, 'public', 'pending-close.txt'), 'close should cancel refresh');
  await new Promise((resolve) => setTimeout(resolve, 5));
  watcher.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(updateCallbacks, callbacksAtClose, 'closing the watcher must prevent pending and future refresh callbacks');
});

test('watcher converges to a quickly repaired edit without publishing transient invalid state', async (t) => {
  const root = await makeProject(t);
  const layoutPath = path.join(root, 'src', 'pages', '_layout.html');
  const validLayout = await readFile(layoutPath, 'utf8');
  const invalidLayout = '<!doctype html><html><head></head><body></body></html>';
  const observedErrors = [];
  let resolveUpdate;
  const updated = new Promise((resolve) => { resolveUpdate = resolve; });
  const watcher = await startSiteWatcher(root, {
    debounceMs: 80,
    onUpdate: (state) => {
      observedErrors.push(state.error);
      resolveUpdate();
    },
  });
  t.after(() => watcher.close());

  await writeFile(layoutPath, invalidLayout);
  await writeFile(layoutPath, validLayout);
  let timeout;
  try {
    await Promise.race([
      updated,
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Timed out waiting for the watcher to reconcile the repaired edit.')), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }

  assert.equal(watcher.state.error, null);
  assert.deepEqual(observedErrors, [null], 'debounced refresh should publish the final valid tree without an intermediate invalid snapshot');
  assert.ok(watcher.state.version > 0);
});

test('watcher retains structured invalid-config context without exposing it in the unavailable page', async (t) => {
  const root = await makeProject(t);
  const updates = [];
  let resolveUpdate;
  const nextUpdate = () => new Promise((resolve) => { resolveUpdate = resolve; });
  const watcher = await startSiteWatcher(root, {
    debounceMs: 20,
    onUpdate(state) {
      updates.push(state);
      resolveUpdate?.(state);
      resolveUpdate = undefined;
    },
  });
  const server = await startDevServer(watcher.state, { host: '127.0.0.1', port: 0 });
  t.after(() => watcher.close());
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const configPath = path.join(root, 'vjsrouter.config.json');

  let updated = nextUpdate();
  await writeFile(configPath, JSON.stringify({ basePath: '/Invalid/' }));
  const rejected = await updated;
  assert.match(rejected.error, /^INVALID_PROJECT_CONFIG:/);
  assert.match(rejected.error, /context=\{"configFile":"vjsrouter\.config\.json","setting":"basePath"\}/);
  const unavailable = await fetch(`http://127.0.0.1:${address.port}/`);
  assert.equal(unavailable.status, 503);
  const body = await unavailable.text();
  assert.match(body, /Project update rejected/);
  assert.doesNotMatch(body, /INVALID_PROJECT_CONFIG|vjsrouter\.config\.json|basePath/,
    'structured diagnostics stay in local development state/logs, not the browser response');

  updated = nextUpdate();
  await writeFile(configPath, JSON.stringify({ basePath: '/' }));
  const restored = await updated;
  assert.equal(restored.error, null);
  assert.equal(updates.length, 2);
});

test('dev watcher discovers new routes and pauses requests for invalid edits', async (t) => {
  const root = await makeProject(t);
  const waiters = [];
  const watcher = await startSiteWatcher(root, {
    debounceMs: 30,
    onUpdate: (state) => waiters.splice(0).forEach((resolve) => resolve(state)),
    onError: (message) => assert.fail(message),
  });
  const server = await startDevServer(watcher.state, { host: '127.0.0.1', port: 0 });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  const eventResponse = await fetch(`${base}/__vjsrouter/events?version=${watcher.state.version}`);
  assert.equal(eventResponse.status, 200);
  const eventReader = eventResponse.body.getReader();
  const readUntil = async (reader, marker) => {
    let text = '';
    const timeout = setTimeout(() => reader.cancel(), 3000);
    try {
      while (!text.includes(marker)) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`Event stream closed before ${marker}.`);
        text += new TextDecoder().decode(value);
      }
      return text;
    } finally {
      clearTimeout(timeout);
    }
  };
  let eventText = await readUntil(eventReader, ': connected');
  const readEventUntil = async (marker) => {
    const next = await readUntil(eventReader, marker);
    eventText += next;
    return eventText;
  };

  const waitForUpdate = () => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for a filesystem update.')), 3000);
    waiters.push((state) => {
      clearTimeout(timeout);
      resolve(state);
    });
  });

  try {
    let updated = waitForUpdate();
    const contactDirectory = path.join(root, 'src', 'pages', 'contact');
    await mkdir(contactDirectory);
    await writeFile(path.join(contactDirectory, 'index.html'), page('Contact', '<h1>Contact page</h1>'));
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    const contact = await fetch(`${base}/contact/`);
    assert.equal(contact.status, 200);
    const contactHtml = await contact.text();
    assert.match(contactHtml, /<h1>Contact page<\/h1>/);
    assert.match(contactHtml, /__vjsrouter\/client\.js\?v=\d+/);

    updated = waitForUpdate();
    await writeFile(path.join(root, 'public', 'watcher-check.txt'), 'asset update');
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    const asset = await fetch(`${base}/watcher-check.txt`);
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), 'asset update');

    updated = waitForUpdate();
    await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), '<h1>Temporary invalid edit</h1>');
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    assert.ok(watcher.state.error);
    const unavailable = await fetch(`${base}/about/`);
    assert.equal(unavailable.status, 503);
    const unavailableHtml = await unavailable.text();
    assert.match(unavailableHtml, /this page will refresh automatically/);
    assert.match(unavailableHtml, /__vjsrouter\/client\.js\?v=\d+/);

    updated = waitForUpdate();
    await writeFile(path.join(root, 'src', 'pages', 'about', 'index.html'), page('About recovered', '<h1>Recovered page</h1>'));
    await updated;
    await readEventUntil(`data: ${watcher.state.version}`);
    assert.equal(watcher.state.error, null);
    const recovered = await fetch(`${base}/about/`);
    assert.equal(recovered.status, 200);
    assert.match(await recovered.text(), /<h1>Recovered page<\/h1>/);

    const staleEvents = await fetch(`${base}/__vjsrouter/events?version=0`);
    const staleReader = staleEvents.body.getReader();
    const staleUpdate = await readUntil(staleReader, `data: ${watcher.state.version}`);
    assert.match(staleUpdate, /event: update/);
    await staleReader.cancel();
  } finally {
    await eventReader.cancel();
    watcher.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
