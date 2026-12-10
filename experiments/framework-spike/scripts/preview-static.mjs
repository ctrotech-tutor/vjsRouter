import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeStaticServer, createStaticServer } from './framework/static-server.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(projectRoot, process.env.PREVIEW_RUNTIME === 'preact' ? 'dist-preact' : 'dist');
const port = Number(process.env.PORT ?? 4173);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`);
}

const { server } = await createStaticServer(outputDirectory, { host: '0.0.0.0', port });
const address = server.address();
console.log(`Serving ${path.relative(projectRoot, outputDirectory)}/ as a local static preview on port ${address.port}.`);
console.log('This preview server is test tooling, not production-host compatibility evidence.');

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await closeStaticServer(server);
}
process.once('SIGINT', () => void shutdown().then(() => process.exit(0)));
process.once('SIGTERM', () => void shutdown().then(() => process.exit(0)));
