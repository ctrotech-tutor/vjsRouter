import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildSite, checkSite } from '../lib/build/build.js';
import { startDevServer } from '../lib/dev-server/server.js';
import { DevSiteState } from '../lib/dev-server/watch.js';
import { discoverSite } from '../lib/routes/discover.js';
import { resolveRoute } from '../lib/routes/resolve.js';

const defaults = {
  routes: 1_000,
  assets: 200,
  requests: 200,
  iterations: 3,
  warmups: 1,
  lookups: 2_000,
};
const minimums = { routes: 2, assets: 1, requests: 1, iterations: 1, warmups: 0, lookups: 1 };

function parseOptions(args) {
  const options = { ...defaults };
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const name = flag?.startsWith('--') ? flag.slice(2) : '';
    if (!Object.hasOwn(defaults, name)) {
      throw new Error(`Unknown option "${flag}". Use ${Object.keys(defaults).map((key) => `--${key}`).join(', ')}.`);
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

async function createSyntheticSite(root, { routes, assets, withLayout, basePath }) {
  const pagesDirectory = path.join(root, 'src', 'pages');
  const publicDirectory = path.join(root, 'public', 'assets');
  await mkdir(pagesDirectory, { recursive: true });
  await mkdir(publicDirectory, { recursive: true });

  if (withLayout) {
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
  }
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

  await writeFile(
    path.join(publicDirectory, 'site.css'),
    '@import "/fonts/site.css"; body { background-image: url("/images/texture.svg"); font: 1rem/1.5 system-ui, sans-serif; }\n',
  );
  for (let index = 1; index < assets; index += 1) {
    await writeFile(path.join(publicDirectory, `asset-${String(index).padStart(5, '0')}.txt`), `Synthetic asset ${index}\n`);
  }
  if (basePath !== '/') {
    await writeFile(path.join(root, 'vjsrouter.config.json'), JSON.stringify({ basePath }, null, 2));
  }
}

function summarize(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const percentile = (fraction) => ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)];
  return {
    min: Number(ordered[0].toFixed(3)),
    median: Number(percentile(0.5).toFixed(3)),
    p95: Number(percentile(0.95).toFixed(3)),
    max: Number(ordered.at(-1).toFixed(3)),
  };
}

function memorySnapshot() {
  const usage = process.memoryUsage();
  return {
    rssMiB: Number((usage.rss / 1024 ** 2).toFixed(1)),
    heapUsedMiB: Number((usage.heapUsed / 1024 ** 2).toFixed(1)),
  };
}

function startMemorySampler() {
  let peak = memorySnapshot();
  let stopped = false;
  const sample = () => {
    const current = memorySnapshot();
    peak = {
      rssMiB: Math.max(peak.rssMiB, current.rssMiB),
      heapUsedMiB: Math.max(peak.heapUsedMiB, current.heapUsedMiB),
    };
  };
  const timer = setInterval(sample, 20);
  timer.unref();
  return () => {
    if (!stopped) {
      stopped = true;
      clearInterval(timer);
      sample();
    }
    return peak;
  };
}

async function measureRepeated(operation, { iterations, warmups }) {
  for (let index = 0; index < warmups; index += 1) await operation();
  const timings = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    await operation();
    timings.push(performance.now() - started);
  }
  return summarize(timings);
}

function measureRouteLookups(manifest, target, count, expectPage, { iterations, warmups }) {
  const operation = () => {
    let matched = 0;
    for (let index = 0; index < count; index += 1) {
      const isPage = resolveRoute(manifest, target).kind === 'page';
      if (isPage) matched += 1;
      if (isPage !== expectPage) throw new Error(`Unexpected resolution for ${target}.`);
    }
    return matched;
  };
  for (let index = 0; index < warmups; index += 1) operation();
  const timings = [];
  let matched = 0;
  for (let index = 0; index < iterations; index += 1) {
    const started = performance.now();
    matched += operation();
    timings.push(((performance.now() - started) * 1_000) / count);
  }
  const expected = expectPage ? count * iterations : 0;
  if (matched !== expected) throw new Error(`Route lookup returned ${matched} page matches; expected ${expected}.`);
  return summarize(timings);
}

async function measureDevRequests(server, manifest, count) {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The benchmark server did not bind a TCP port.');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const firstNestedRoute = manifest.routes.find((route) => route.pathname !== prefixPath(manifest.basePath, '/'));
  const lastRoute = manifest.routes.at(-1);
  const asset = manifest.assets[0];
  if (!firstNestedRoute || !lastRoute || !asset) throw new Error('The benchmark site is missing expected routes/assets.');
  const targets = [
    prefixPath(manifest.basePath, '/'),
    firstNestedRoute.pathname,
    lastRoute.pathname,
    asset.urlPath,
    prefixPath(manifest.basePath, '/benchmark-missing/'),
  ];
  const expectedStatuses = [200, 200, 200, 200, 404];
  const timings = [];
  for (let index = 0; index < count; index += 1) {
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

function prefixPath(basePath, routePath) {
  if (basePath === '/') return routePath;
  return `${basePath.slice(0, -1)}${routePath}`;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
}

async function measureScenario(temporaryRoot, scenario, options) {
  const stopMemorySampler = startMemorySampler();
  try {
    const root = path.join(temporaryRoot, scenario.name);
    await mkdir(root);
    await createSyntheticSite(root, { ...options, ...scenario });
    const memoryAfterGeneration = memorySnapshot();
    const timingOptions = { iterations: options.iterations, warmups: options.warmups };
    const discoveryMs = await measureRepeated(() => discoverSite(root), timingOptions);
    let manifest;
    const checkMs = await measureRepeated(async () => { manifest = await checkSite(root); }, timingOptions);
    const buildMs = await measureRepeated(() => buildSite(root), timingOptions);
    manifest = await discoverSite(root);
    const lastRoute = manifest.routes.at(-1);
    if (!lastRoute) throw new Error(`No routes generated for ${scenario.name}.`);

    const routeLookupUs = {
      lastRoute: measureRouteLookups(manifest, lastRoute.pathname, options.lookups, true, timingOptions),
      missingRoute: measureRouteLookups(manifest, prefixPath(manifest.basePath, '/__benchmark_missing__/'), options.lookups, false, timingOptions),
    };

    const server = await startDevServer(new DevSiteState(manifest), { host: '127.0.0.1', port: 0 });
    let developmentRequestLatencyMs;
    try {
      developmentRequestLatencyMs = await measureDevRequests(server, manifest, options.requests);
    } finally {
      await closeServer(server);
    }
    const peakSampledMemory = stopMemorySampler();
    return {
      scenario,
      workload: {
        routes: manifest.routes.length,
        publicAssets: manifest.assets.length,
        sourceFiles: manifest.routes.length + manifest.assets.length + (manifest.layout ? 1 : 0) + (manifest.notFound ? 1 : 0),
        checkBuildIterations: options.iterations,
        warmupIterations: options.warmups,
        routeLookupsPerSample: options.lookups,
        developmentRequests: options.requests,
      },
      duration: {
        discoveryMs,
        checkMs,
        buildMs,
        routeLookupMicrosecondsPerOperation: routeLookupUs,
        developmentRequestLatencyMs,
      },
      memory: {
        afterGeneration: memoryAfterGeneration,
        peakSampledDuringScenario: peakSampledMemory,
        afterScenario: memorySnapshot(),
        samplingIntervalMs: 20,
      },
    };
  } finally {
    stopMemorySampler();
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-benchmark-'));
  try {
    const scenarios = [
      { name: 'root-layout', withLayout: true, basePath: '/' },
      { name: 'nonroot-layout-css-rewrite', withLayout: true, basePath: '/benchmark/' },
      { name: 'root-no-layout', withLayout: false, basePath: '/' },
    ];
    const results = [];
    for (const scenario of scenarios) results.push(await measureScenario(temporaryRoot, scenario, options));
    process.stdout.write(`${JSON.stringify({
      runtime: {
        node: process.version,
        platform: `${os.platform()}-${os.release()}`,
        architecture: os.arch(),
        cpu: os.cpus()[0]?.model ?? 'unknown',
        logicalCpus: os.cpus().length,
      },
      options,
      scenarios: results,
      disclaimer: 'Synthetic diagnostic baseline for this machine only. Results are not a CI threshold or performance claim; compare identical environments and workloads.',
    }, null, 2)}\n`);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
