import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildSite, checkSite } from '../lib/build/build.js';
import { startDevServer } from '../lib/dev-server/server.js';
import { DevSiteState } from '../lib/dev-server/watch.js';

const defaults = {
  routes: 1_000,
  assets: 200,
  requests: 200,
  iterations: 3,
};

function parseOptions(args) {
  const options = { ...defaults };
  const minimums = { routes: 2, assets: 1, requests: 1, iterations: 1 };
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const name = flag?.startsWith('--') ? flag.slice(2) : '';
    if (!Object.hasOwn(defaults, name)) {
      throw new Error(`Unknown option "${flag}". Use --routes, --assets, --requests, or --iterations.`);
    }
    const rawValue = args[index + 1];
    if (!rawValue || rawValue.startsWith('--')) throw new Error(`Expected an integer after ${flag}.`);
    const value = Number(rawValue);
    if (!Number.isSafeInteger(value) || value < minimums[name]) {
      throw new Error(`${flag} must be an integer of at least ${minimums[name]}.`);
    }
    options[name] = value;
  }
  return options;
}

function htmlPage(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="Synthetic benchmark page"></head><body>${body}</body></html>\n`;
}

async function createSyntheticSite(root, { routes, assets }) {
  const pagesDirectory = path.join(root, 'src', 'pages');
  const publicDirectory = path.join(root, 'public', 'assets');
  await mkdir(pagesDirectory, { recursive: true });
  await mkdir(publicDirectory, { recursive: true });

  await writeFile(path.join(pagesDirectory, '_layout.html'), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Synthetic site</title>
  <link rel="stylesheet" href="/assets/site.css">
  <!-- vjs:head -->
</head>
<body>
  <header><a href="/">Synthetic site</a></header>
  <main><!-- vjs:content --></main>
</body>
</html>
`);
  await writeFile(path.join(pagesDirectory, '404.html'), htmlPage('Not found', '<h1>Not found</h1>'));
  await writeFile(path.join(pagesDirectory, 'index.html'), htmlPage('Home', '<h1>Home</h1><a href="/section-000/page-00001/">Deep page</a>'));

  for (let index = 1; index < routes; index += 1) {
    const section = String(Math.floor((index - 1) / 100)).padStart(3, '0');
    const page = `page-${String(index).padStart(5, '0')}`;
    const directory = path.join(pagesDirectory, `section-${section}`, page);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'index.html'), htmlPage(
      `Page ${index}`,
      `<h1>Page ${index}</h1><p>A representative generated route.</p><a href="/">Home</a>`,
    ));
  }

  await writeFile(path.join(publicDirectory, 'site.css'), 'body { font: 1rem/1.5 system-ui, sans-serif; }\n');
  for (let index = 1; index < assets; index += 1) {
    await writeFile(path.join(publicDirectory, `asset-${String(index).padStart(5, '0')}.txt`), `Synthetic asset ${index}\n`);
  }
}

function summarize(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const percentile = (fraction) => ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)];
  return {
    min: Number(ordered[0].toFixed(2)),
    median: Number(percentile(0.5).toFixed(2)),
    p95: Number(percentile(0.95).toFixed(2)),
    max: Number(ordered.at(-1).toFixed(2)),
  };
}

function memorySnapshot() {
  const usage = process.memoryUsage();
  return {
    rssMiB: Number((usage.rss / 1024 ** 2).toFixed(1)),
    heapUsedMiB: Number((usage.heapUsed / 1024 ** 2).toFixed(1)),
  };
}

async function measureDevRequests(server, options, deepPath) {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The benchmark server did not bind a TCP port.');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const targets = ['/', deepPath, '/assets/site.css', '/benchmark-missing/'];
  const expectedStatuses = [200, 200, 200, 404];
  const timings = [];
  for (let index = 0; index < options.requests; index += 1) {
    const targetIndex = index % targets.length;
    const started = performance.now();
    const response = await fetch(`${baseUrl}${targets[targetIndex]}`);
    await response.arrayBuffer();
    if (response.status !== expectedStatuses[targetIndex]) {
      throw new Error(`Unexpected status ${response.status} for ${targets[targetIndex]}.`);
    }
    timings.push(performance.now() - started);
  }
  return summarize(timings);
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-benchmark-'));
  let server;
  try {
    await createSyntheticSite(temporaryRoot, options);
    const memoryAfterGeneration = memorySnapshot();
    const checkTimings = [];
    let manifest;
    for (let iteration = 0; iteration < options.iterations; iteration += 1) {
      const started = performance.now();
      manifest = await checkSite(temporaryRoot);
      checkTimings.push(performance.now() - started);
    }

    const buildTimings = [];
    for (let iteration = 0; iteration < options.iterations; iteration += 1) {
      const started = performance.now();
      await buildSite(temporaryRoot);
      buildTimings.push(performance.now() - started);
    }
    const memoryAfterBuilds = memorySnapshot();

    server = await startDevServer(new DevSiteState(manifest), { host: '127.0.0.1', port: 0 });
    const devRequestLatenciesMs = await measureDevRequests(
      server,
      options,
      '/section-000/page-00001/',
    );
    const memoryAfterRequests = memorySnapshot();

    process.stdout.write(`${JSON.stringify({
      runtime: {
        node: process.version,
        platform: `${os.platform()}-${os.release()}`,
        architecture: os.arch(),
        cpu: os.cpus()[0]?.model ?? 'unknown',
        logicalCpus: os.cpus().length,
      },
      workload: {
        routes: manifest.routes.length,
        publicAssets: manifest.assets.length,
        sourceFiles: manifest.routes.length + manifest.assets.length + (manifest.layout ? 1 : 0) + (manifest.notFound ? 1 : 0),
        checkAndBuildIterations: options.iterations,
        developmentRequests: options.requests,
        layoutComposition: true,
      },
      durationMs: {
        check: summarize(checkTimings),
        build: summarize(buildTimings),
        developmentRequestLatency: devRequestLatenciesMs,
      },
      memory: {
        afterGeneratingSite: memoryAfterGeneration,
        afterCheckAndBuild: memoryAfterBuilds,
        afterDevelopmentRequests: memoryAfterRequests,
      },
      disclaimer: 'Synthetic baseline for this machine only; not a CI performance threshold or a speed claim.',
    }, null, 2)}\n`);
  } finally {
    if (server) await closeServer(server);
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
