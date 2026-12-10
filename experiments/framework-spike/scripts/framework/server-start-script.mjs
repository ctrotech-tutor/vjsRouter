export const startScriptSource = `import { pathToFileURL } from 'node:url';
import { startNodeServer } from './entry.mjs';

function parsePort(value) {
  if (value === undefined || value === '') return 3000;
  if (!/^(0|[1-9]\\d{0,4})$/.test(value)) throw new Error('PORT must be an integer from 0 through 65535.');
  const port = Number(value);
  if (port > 65535) throw new Error('PORT must be an integer from 0 through 65535.');
  return port;
}

export async function runStartCommand({ env = process.env, logger = console, processObject = process } = {}) {
  const host = env.HOST || '0.0.0.0';
  const port = parsePort(env.PORT);
  const runtime = await startNodeServer({ host, port, logger });
  const address = runtime.address;
  const bound = typeof address === 'object' && address ? address.port : port;
  logger.log('vjsRouter SSR server listening on ' + host + ':' + bound);

  let shuttingDown = false;
  let forceTimer;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log(signal + ' received; draining HTTP connections.');
    forceTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; closing remaining connections.');
      runtime.server.closeAllConnections?.();
    }, 10_000);
    forceTimer.unref?.();
    runtime.close().then(() => {
      clearTimeout(forceTimer);
      logger.log('HTTP server stopped.');
      processObject.exitCode = 0;
    }, (error) => {
      clearTimeout(forceTimer);
      logger.error('HTTP server shutdown failed.', error);
      processObject.exitCode = 1;
    }).finally(() => {
      processObject.removeListener('SIGINT', onSigint);
      processObject.removeListener('SIGTERM', onSigterm);
    });
  };
  const onSigint = () => shutdown('SIGINT');
  const onSigterm = () => shutdown('SIGTERM');
  processObject.on('SIGINT', onSigint);
  processObject.on('SIGTERM', onSigterm);
  return { ...runtime, shutdown, get shuttingDown() { return shuttingDown; } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStartCommand().catch((error) => {
    console.error('Could not start the vjsRouter SSR server.', error);
    process.exitCode = 1;
  });
}
`;
