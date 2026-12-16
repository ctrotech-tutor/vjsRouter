import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const repositoryRoot = path.resolve(import.meta.dirname, '..');
const npmCli = process.env.npm_execpath;

function runNpm(args, { cwd, timeout = 180_000 }) {
  const command = npmCli ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const commandArgs = npmCli ? [npmCli, ...args] : args;
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: 'utf8',
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    shell: !npmCli && process.platform === 'win32',
  });
  assert.ifError(result.error);
  assert.equal(
    result.status,
    0,
    [
      `Command failed: npm ${args.join(' ')}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join('\n'),
  );
  return result.stdout;
}

function runInstalledCli(consumerDirectory, args, cwd = consumerDirectory) {
  const cliPath = path.join(consumerDirectory, 'node_modules', 'vjsrouter', 'lib', 'cli.js');
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, [`Command failed: vjsrouter ${args.join(' ')}`, result.stdout, result.stderr].filter(Boolean).join('\n'));
  return result.stdout;
}

test('packed package installs in an isolated consumer and its CLI checks and builds a site', { timeout: 240_000 }, async (t) => {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-pack-install-'));
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));

  const packDirectory = path.join(temporaryRoot, 'pack');
  const packageSourceDirectory = path.join(temporaryRoot, 'source');
  const consumerDirectory = path.join(temporaryRoot, 'consumer');
  await mkdir(packDirectory);
  await mkdir(packageSourceDirectory);
  await mkdir(consumerDirectory);

  for (const entry of ['LICENSE', 'README.md', 'docs', 'node_modules', 'package-lock.json', 'package.json', 'scripts', 'src', 'templates', 'tsconfig.json']) {
    await cp(path.join(repositoryRoot, entry), path.join(packageSourceDirectory, entry), { recursive: true });
  }
  await assert.rejects(access(path.join(packageSourceDirectory, 'lib')), { code: 'ENOENT' });

  const packOutput = runNpm(['pack', '--json', '--pack-destination', packDirectory], {
    cwd: packageSourceDirectory,
  });
  const [packed] = JSON.parse(packOutput);
  assert.ok(packed?.filename, 'npm pack should report the generated tarball filename.');
  assert.ok(packed.files.some(({ path: file }) => file === 'lib/cli.js'), 'the tarball must contain the CLI entry point.');
  assert.ok(packed.files.some(({ path: file }) => file === 'lib/build/build.js'), 'the tarball must contain build implementation code.');
  assert.ok(packed.files.some(({ path: file }) => file === 'lib/browser/runtime.js'), 'the tarball must contain the optional browser runtime entry point.');
  assert.ok(packed.files.some(({ path: file }) => file === 'templates/starter/src/pages/index.html'), 'the tarball must include the starter template.');
  const packedPaths = new Set(packed.files.map(({ path: file }) => file));
  const browserEntry = await readFile(path.join(packageSourceDirectory, 'lib/browser/runtime.js'), 'utf8');
  assert.doesNotMatch(browserEntry, /\bfrom\s+['"]node:/, 'the browser entry point must not import Node built-ins.');
  assert.doesNotMatch(browserEntry, /\bfrom\s+['"](?:parse5|postcss|postcss-value-parser)/, 'the browser entry point must not require production package dependencies.');
  assert.ok(gzipSync(browserEntry, { level: 9 }).byteLength < 6 * 1024, 'the browser entry must remain below the provisional 6 KiB gzip budget.');
  assert.ok(brotliCompressSync(browserEntry).byteLength < 5 * 1024, 'the browser entry must remain below the provisional 5 KiB Brotli budget.');
  assert.ok(packedPaths.has('LICENSE'), 'the tarball must include the selected license text.');
  for (const starterFile of [
    'templates/starter/gitignore',
    'templates/starter/README.md',
    'templates/starter/public/assets/logo.svg',
    'templates/starter/public/assets/site.css',
    'templates/starter/src/pages/_layout.html',
    'templates/starter/src/pages/404.html',
    'templates/starter/src/pages/about/index.html',
    'templates/starter/src/pages/index.html',
  ]) {
    assert.ok(packedPaths.has(starterFile), `the tarball must include ${starterFile}.`);
  }
  for (const requiredFile of [
    'docs/getting-started.md',
    'docs/project-model.md',
    'docs/cli-reference.md',
    'docs/layouts-and-html.md',
    'docs/development-server.md',
    'docs/deployment.md',
    'docs/browser-runtime.md',
    'docs/troubleshooting.md',
    'docs/design/route-contract.md',
    'docs/design/configuration-contract.md',
    'docs/design/base-path-contract.md',
  ]) {
    assert.ok(packedPaths.has(requiredFile), `the tarball must contain ${requiredFile}.`);
  }
  for (const internalFile of [
    'docs/design/project-status.md',
    'docs/design/initial-product-brief.md',
    'docs/design/dev-server-contract.md',
    'docs/design/performance-benchmark.md',
    'docs/design/layout-composition-spike.md',
  ]) {
    assert.equal(packedPaths.has(internalFile), false, `the tarball must exclude internal document ${internalFile}.`);
  }
  const readme = await readFile(path.join(packageSourceDirectory, 'README.md'), 'utf8');
  for (const [, linkedFile] of readme.matchAll(/\]\((docs\/[^)#]+\.md)\)/g)) {
    assert.ok(packedPaths.has(linkedFile), `README links to ${linkedFile}, which must be present in the tarball.`);
  }
  for (const document of [
    'docs/getting-started.md',
    'docs/project-model.md',
    'docs/cli-reference.md',
    'docs/layouts-and-html.md',
    'docs/development-server.md',
    'docs/deployment.md',
    'docs/troubleshooting.md',
    'docs/design/route-contract.md',
    'docs/design/configuration-contract.md',
    'docs/design/base-path-contract.md',
  ]) {
    const source = await readFile(path.join(packageSourceDirectory, document), 'utf8');
    for (const [, target] of source.matchAll(/\]\(([^)]+)\)/g)) {
      const relativeTarget = target.split(/[?#]/, 1)[0];
      if (!relativeTarget || /^[a-z][a-z\d+.-]*:/i.test(relativeTarget) || relativeTarget.startsWith('/')) continue;
      const resolvedTarget = path.posix.normalize(path.posix.join(path.posix.dirname(document), relativeTarget));
      assert.ok(packedPaths.has(resolvedTarget), `${document} links to ${resolvedTarget}, which must be present in the tarball.`);
    }
  }

  const tarballPath = path.join(packDirectory, packed.filename);
  await writeFile(path.join(consumerDirectory, 'package.json'), JSON.stringify({
    name: 'vjsrouter-install-smoke-consumer',
    private: true,
    version: '1.0.0',
  }, null, 2) + '\n');
  runNpm([
    'install',
    '--no-audit',
    '--no-fund',
    '--prefer-offline',
    '--prefix',
    consumerDirectory,
    tarballPath,
  ], { cwd: consumerDirectory });

  const installedManifest = JSON.parse(await readFile(
    path.join(consumerDirectory, 'node_modules', 'vjsrouter', 'package.json'),
    'utf8',
  ));
  assert.equal(installedManifest.bin.vjsrouter, 'lib/cli.js');
  assert.equal(installedManifest.private, false, 'the owner explicitly authorized public publication of the package.');
  assert.equal(installedManifest.license, 'MIT');
  assert.match(await readFile(path.join(consumerDirectory, 'node_modules', 'vjsrouter', 'LICENSE'), 'utf8'), /^MIT License\r?\n\r?\nCopyright © 2026 Odejobi Abiola Samuel/m);
  assert.equal(installedManifest.repository.url, 'git+https://github.com/ctrotech-tutor/vjsRouter.git');
  assert.equal(installedManifest.homepage, 'https://vjsrouter.vercel.app/');
  assert.equal(installedManifest.author, 'Odejobi Abiola Samuel');
  assert.deepEqual(installedManifest.publishConfig, { access: 'public', provenance: true });
  assert.match(installedManifest.description, /static-first.*vanilla HTML sites/i);
  for (const versionCommand of ['--version', '-v', 'version']) {
    const versionOutput = runNpm([
      'exec', '--prefix', consumerDirectory, '--', 'vjsrouter', versionCommand,
    ], { cwd: consumerDirectory });
    assert.equal(versionOutput.trim(), `vjsrouter ${installedManifest.version}`);
  }
  const recoveryHelp = runNpm([
    'exec', '--prefix', consumerDirectory, '--', 'vjsrouter', 'recover', '--help',
  ], { cwd: consumerDirectory });
  assert.match(recoveryHelp, /--restore-previous/);
  assert.match(recoveryHelp, /--keep-current/);
  assert.match(recoveryHelp, /--confirm-no-build/);

  const starterDirectory = path.join(consumerDirectory, 'generated-starter');
  const initOutput = runInstalledCli(consumerDirectory, ['init', 'generated-starter', '--no-install']);
  assert.match(initOutput, /Skipped dependency installation/);
  const starterPackage = JSON.parse(await readFile(path.join(starterDirectory, 'package.json'), 'utf8'));
  assert.equal(starterPackage.devDependencies.vjsrouter, `^${installedManifest.version}`);
  assert.match(runInstalledCli(consumerDirectory, ['check'], starterDirectory), /Checked 2 routes and 2 public files\./);
  assert.match(runInstalledCli(consumerDirectory, ['build'], starterDirectory), /Built 2 routes and 2 public files/);
  assert.match(await readFile(path.join(starterDirectory, 'dist', 'index.html'), 'utf8'), /A little space to make your own/);

  const pagesDirectory = path.join(consumerDirectory, 'src', 'pages');
  await mkdir(pagesDirectory, { recursive: true });
  await mkdir(path.join(consumerDirectory, 'public'));
  await writeFile(path.join(pagesDirectory, 'index.html'), [
    '<!doctype html>',
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Installed CLI smoke test</title></head>',
    '<body><main><h1>Installed package works</h1></main></body>',
    '</html>',
    '',
  ].join('\n'));

  const checkOutput = runNpm([
    'exec', '--prefix', consumerDirectory, '--', 'vjsrouter', 'check',
  ], { cwd: consumerDirectory });
  assert.match(checkOutput, /Checked 1 routes and 0 public files\./);

  const buildOutput = runNpm([
    'exec', '--prefix', consumerDirectory, '--', 'vjsrouter', 'build',
  ], { cwd: consumerDirectory });
  assert.match(buildOutput, /Built 1 routes and 0 public files/);

  const builtFiles = (await readdir(path.join(consumerDirectory, 'dist'))).sort();
  assert.deepEqual(builtFiles, ['404.html', 'index.html']);
  const builtHome = await readFile(path.join(consumerDirectory, 'dist', 'index.html'), 'utf8');
  assert.match(builtHome, /Installed package works/);
  assert.match(await readFile(path.join(consumerDirectory, 'dist', '404.html'), 'utf8'), /Page not found/);
});
