import { startSiteWatcher } from '../../lib/dev-server/watch.js';

const watcher = await startSiteWatcher(process.cwd(), {
  debounceMs: 20,
  reconciliationIntervalMs: Number(process.env.VJSROUTER_TEST_RECONCILIATION_INTERVAL_MS ?? 10_000),
  onUpdate(state) {
    console.log(`TEST_STATE ${state.version} ${state.error ? 'invalid' : 'valid'} ${state.basePath} ${state.manifest.assets.map(({ source }) => source).join(',')}`);
  },
  onError(message) {
    console.error(`TEST_WATCH_ERROR ${message}`);
  },
});

console.log('TEST_WATCH_HARNESS_READY');
const keepAlive = setInterval(() => {}, 60_000);
const stop = () => {
  clearInterval(keepAlive);
  watcher.close();
  process.exit(0);
};
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (chunk.includes('STOP')) stop();
});
process.once('SIGTERM', stop);
