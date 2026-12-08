import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

const originalWatch = fs.watch;
const injectedFailures = Number(process.env.VJSROUTER_TEST_WATCH_FAILURES ?? 0);
const runtimeErrorPath = process.env.VJSROUTER_TEST_WATCH_RUNTIME_ERROR_PATH;
const droppedEventPaths = new Set(JSON.parse(process.env.VJSROUTER_TEST_DROP_WATCH_EVENTS_PATHS ?? '[]').map((target) => path.resolve(target)));
let calls = 0;
let successfulWatches = 0;
let runtimeErrorInjected = false;
let rootWatchCount = 0;

fs.watch = (...args) => {
  calls += 1;
  if (calls <= injectedFailures) {
    const failure = new Error(`Injected fs.watch startup failure ${calls}.`);
    Object.assign(failure, { code: 'EIO' });
    throw failure;
  }
  const watchArguments = droppedEventPaths.has(path.resolve(args[0])) && typeof args[2] === 'function'
    ? [args[0], args[1], () => {}]
    : args;
  const watcher = originalWatch(...watchArguments);
  successfulWatches += 1;
  if (successfulWatches === 4) console.log('TEST_WATCH_SET_READY');
  if (runtimeErrorPath && path.resolve(args[0]) === path.resolve(runtimeErrorPath)) {
    rootWatchCount += 1;
    console.log(`TEST_ROOT_WATCH_COUNT ${rootWatchCount}`);
    if (!runtimeErrorInjected) {
      runtimeErrorInjected = true;
      setTimeout(() => {
        console.log('TEST_RUNTIME_WATCH_ERROR_INJECTED');
        const failure = new Error('Injected fs.watch runtime failure.');
        Object.assign(failure, { code: 'EIO' });
        watcher.emit('error', failure);
      }, 5);
    }
  }
  return watcher;
};

syncBuiltinESMExports();
