import { request as httpRequest } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildSite } from '../lib/build/build.js';
import { startDevServer } from '../lib/dev-server/server.js';
import { startSiteWatcher } from '../lib/dev-server/watch.js';

const rounds = process.argv[2] === undefined ? 10 : Number(process.argv[2]);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) {
  console.error('Usage: node scripts/soak.mjs [rounds: 1..100]');
  process.exitCode = 2;
} else {
  const trackedResourceTypes = ['FSWatcher', 'TCPServerWrap', 'TCPSocketWrap'];

  function resourceCounts() {
    const counts = Object.create(null);
    for (const type of process.getActiveResourcesInfo()) counts[type] = (counts[type] ?? 0) + 1;
    return Object.fromEntries(trackedResourceTypes.map((type) => [type, counts[type] ?? 0]));
  }

  function memorySnapshot() {
    const usage = process.memoryUsage();
    return {
      rssMiB: Number((usage.rss / 1024 ** 2).toFixed(1)),
      heapUsedMiB: Number((usage.heapUsed / 1024 ** 2).toFixed(1)),
    };
  }

  function fetchText(url) {
    return new Promise((resolve, reject) => {
      const request = httpRequest(url, { agent: false }, (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.once('error', reject);
        response.once('end', () => resolve({
          status: response.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      request.setTimeout(5_000, () => request.destroy(new Error(`Timed out requesting ${url}.`)));
      request.once('error', reject);
      request.end();
    });
  }

  async function waitForVersion(state, previousVersion, timeoutMs = 3_000) {
    if (state.version > previousVersion) return;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Watcher did not publish an update from version ${previousVersion}.`));
      }, timeoutMs);
      const unsubscribe = state.subscribe(() => {
        if (state.version <= previousVersion) return;
        clearTimeout(timeout);
        unsubscribe();
        resolve();
      });
    });
  }

  async function waitForResources(baseline, timeoutMs = 2_000) {
    const deadline = performance.now() + timeoutMs;
    let current;
    do {
      await new Promise((resolve) => setTimeout(resolve, 20));
      current = resourceCounts();
      if (trackedResourceTypes.every((type) => current[type] <= baseline[type])) return current;
    } while (performance.now() < deadline);
    throw new Error(`Tracked async resources did not return to baseline: ${JSON.stringify({ baseline, current })}.`);
  }

  async function closeServer(server) {
    if (!server) return;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }

  async function main() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'vjsrouter-soak-'));
    const pagesDirectory = path.join(root, 'src', 'pages');
    const publicDirectory = path.join(root, 'public');
    await mkdir(pagesDirectory, { recursive: true });
    await mkdir(publicDirectory, { recursive: true });
    await writeFile(path.join(pagesDirectory, 'index.html'), '<!doctype html><html><head><title>Soak</title></head><body><h1>Round 0</h1></body></html>\n');
    await writeFile(path.join(pagesDirectory, '404.html'), '<!doctype html><html><head><title>Missing</title></head><body><h1>Missing</h1></body></html>\n');
    await writeFile(path.join(publicDirectory, 'health.txt'), 'healthy\n');

    const baselineResources = resourceCounts();
    const baselineMemory = memorySnapshot();
    let peakMemory = baselineMemory;
    const timingsMs = [];
    const resourceSnapshots = [];
    try {
      for (let round = 1; round <= rounds; round += 1) {
        const started = performance.now();
        let watcher;
        let server;
        try {
          watcher = await startSiteWatcher(root, { debounceMs: 10, reconciliationIntervalMs: 1_000 });
          const state = watcher.state;
          server = await startDevServer(state, { host: '127.0.0.1', port: 0 });
          const address = server.address();
          if (!address || typeof address === 'string') throw new Error('The soak server did not bind a TCP port.');
          const url = `http://127.0.0.1:${address.port}`;

          const initial = await fetchText(`${url}/`);
          if (initial.status !== 200 || !initial.body.includes(`Round ${round - 1}`)) throw new Error(`Initial page response was incorrect in round ${round}: HTTP ${initial.status}.`);
          const asset = await fetchText(`${url}/health.txt`);
          if (asset.status !== 200 || asset.body !== 'healthy\n') throw new Error('Public asset response was incorrect.');

          const previousVersion = state.version;
          await writeFile(path.join(pagesDirectory, 'index.html'), `<!doctype html><html><head><title>Soak</title></head><body><h1>Round ${round}</h1></body></html>\n`);
          await waitForVersion(state, previousVersion);
          if (state.error) throw new Error(`Watcher rejected the soak edit: ${state.error}`);
          const updated = await fetchText(`${url}/`);
          if (updated.status !== 200 || !updated.body.includes(`Round ${round}`)) throw new Error(`Updated page response was incorrect in round ${round}.`);

          const built = await buildSite(root);
          const generated = await readFile(path.join(built.outputDirectory, 'index.html'), 'utf8');
          if (!generated.includes(`Round ${round}`)) throw new Error(`Build output was stale in round ${round}.`);
        } finally {
          try {
            await closeServer(server);
          } finally {
            watcher?.close();
          }
        }

        const resources = await waitForResources(baselineResources);
        resourceSnapshots.push(resources);
        const memory = memorySnapshot();
        peakMemory = {
          rssMiB: Math.max(peakMemory.rssMiB, memory.rssMiB),
          heapUsedMiB: Math.max(peakMemory.heapUsedMiB, memory.heapUsedMiB),
        };
        timingsMs.push(Number((performance.now() - started).toFixed(2)));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }

    return {
      rounds,
      runtime: { node: process.version, platform: `${os.platform()}-${os.release()}`, architecture: os.arch() },
      resources: { baseline: baselineResources, afterEachRound: resourceSnapshots, tracked: trackedResourceTypes },
      memory: { baseline: baselineMemory, peakObserved: peakMemory, afterSoak: memorySnapshot() },
      roundDurationMs: timingsMs,
      disclaimer: 'Diagnostic lifecycle soak only. Resource counts cover selected Node handle types and cannot prove absence of all leaks or bound transient peaks between snapshots.',
    };
  }

  main().then((result) => {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }).catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  });
}
