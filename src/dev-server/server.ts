import { createReadStream } from 'node:fs';
import { openProjectFile, readProjectFile } from '../fs/project-file.ts';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { UserError } from '../errors.ts';
import { addDevClientScript } from '../html/compose.ts';
import { renderNotFound, renderSourcePage } from '../html/render.ts';
import { rewriteCssUrls, rewriteHtmlUrls } from '../html/urls.ts';
import { prefixBasePath } from '../routes/paths.ts';
import { normalizeRequestPath, resolveRoute } from '../routes/resolve.ts';
import type { DevSiteState } from './watch.ts';
import type { AssetEntry } from '../types.ts';

const devClientPath = '/__vjsrouter/client.js';
const devEventsPath = '/__vjsrouter/events';
const maxRequestTargetBytes = 8 * 1024;
const maxHeaderBytes = 16 * 1024;
const headersTimeoutMs = 15_000;
const requestTimeoutMs = 30_000;
const keepAliveTimeoutMs = 5_000;
const maxTcpConnections = 256;
const maxActiveRequests = 64;
const maxEventClients = 64;
function devClient(version: number, basePath: string): string {
  const eventsPath = prefixBasePath(basePath, devEventsPath);
  return `const version = ${version}; const updates = new EventSource(${JSON.stringify(eventsPath)} + "?version=" + version); updates.addEventListener("update", (event) => { if (event.data !== String(version)) location.reload(); });`;
}

function invalidUpdatePage(version: number, basePath: string): string {
  const clientPath = prefixBasePath(basePath, devClientPath);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invalid project update</title></head><body><main><h1>Project update rejected</h1><p>Check the development server output, fix the reported issue, and this page will refresh automatically.</p></main><script defer src="${clientPath}?v=${version}"></script></body></html>`;
}

function renderFailurePage(version: number, basePath: string): string {
  const clientPath = prefixBasePath(basePath, devClientPath);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page could not be rendered</title></head><body><main><h1>Page could not be rendered</h1><p>Check the development server output. This page will refresh after the next project update.</p></main><script defer src="${clientPath}?v=${version}"></script></body></html>`;
}
const contentTypes: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
};

export interface DevServerOptions {
  readonly host?: string;
  readonly port?: number;
}

function projectAssetReadFailure(asset: AssetEntry, operation: string, cause: unknown): UserError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  const systemCode = (cause as NodeJS.ErrnoException).code;
  return new UserError(`Could not read public asset ${asset.source} during ${operation}: ${detail}${systemCode ? ` (${systemCode})` : ''}.`, {
    cause,
    code: 'PROJECT_READ_FAILED',
    context: { source: asset.source, role: 'public-asset', operation },
  });
}

function causeSummary(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const code = (cause as NodeJS.ErrnoException).code;
  const classification = cause instanceof UserError ? cause.code : code;
  return `${classification ? `${classification}: ` : ''}${cause.message}`;
}

function logRequestFailure(error: unknown): void {
  if (error instanceof UserError) {
    const cause = error.cause === undefined ? '' : ` cause=${JSON.stringify(causeSummary(error.cause))}`;
    console.error(`[dev] ${error.code}: ${error.message} context=${JSON.stringify(error.context)}${cause}`);
  } else {
    console.error('[dev] Unclassified request failure:', error);
  }
}

function send(response: ServerResponse, statusCode: number, body: string | Buffer, contentType: string, headOnly: boolean): void {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  response.writeHead(statusCode, {
    'content-type': contentType,
    'content-length': bytes.byteLength,
    'x-content-type-options': 'nosniff',
  });
  response.end(headOnly ? undefined : bytes);
}

async function sendAsset(
  publicDirectory: string,
  asset: AssetEntry,
  basePath: string,
  response: ServerResponse,
  headOnly: boolean,
): Promise<void> {
  const extension = path.extname(asset.source).toLowerCase();
  const contentType = contentTypes[extension] ?? 'application/octet-stream';
  if (extension === '.css' && basePath !== '/') {
    let source: Buffer;
    try {
      source = Buffer.from(await readProjectFile(publicDirectory, asset.source));
    } catch (error) {
      throw projectAssetReadFailure(asset, 'read-css', error);
    }
    const bytes = Buffer.from(rewriteCssUrls(source.toString('utf8'), basePath));
    response.writeHead(200, {
      'content-type': contentType,
      'content-length': bytes.byteLength,
      'x-content-type-options': 'nosniff',
    });
    response.end(headOnly ? undefined : bytes);
    return;
  }

  let file;
  try {
    file = await openProjectFile(publicDirectory, asset.source);
  } catch (error) {
    throw projectAssetReadFailure(asset, 'open', error);
  }
  try {
    let info;
    try {
      info = await file.stat();
    } catch (error) {
      throw projectAssetReadFailure(asset, 'stat-open-file', error);
    }
    if (!info.isFile()) {
      throw projectAssetReadFailure(asset, 'validate-file-type', new Error(`Public asset is no longer a regular file: ${asset.source}.`));
    }
    response.writeHead(200, {
      'content-type': contentType,
      'content-length': info.size,
      'x-content-type-options': 'nosniff',
    });
    if (headOnly || info.size === 0) {
      response.end();
      return;
    }

    let transferred = 0;
    const lengthVerifier = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        transferred += chunk.length;
        callback(null, chunk);
      },
      flush(callback) {
        callback(transferred === info.size ? undefined : new Error(
          `Public asset ${asset.source} changed size during transfer (expected ${info.size} bytes, read ${transferred}).`,
        ));
      },
    });
    try {
      await pipeline(
        file.createReadStream({ autoClose: false, start: 0, end: info.size - 1 }),
        lengthVerifier,
        response,
      );
    } catch {
      // pipeline destroys the response if the client disconnects or the file changes
      // in a way that invalidates the advertised content length.
      if (!response.destroyed) response.destroy();
    }
  } finally {
    await file.close();
  }
}

async function handleRequest(
  state: DevSiteState,
  method: string,
  requestTarget: string | undefined,
  response: ServerResponse,
  eventClients: Set<ServerResponse>,
  eventHeartbeats: Map<ServerResponse, NodeJS.Timeout>,
): Promise<void> {
  const headOnly = method === 'HEAD';
  if (method !== 'GET' && !headOnly) {
    response.writeHead(405, { allow: 'GET, HEAD', connection: 'close' });
    response.end();
    return;
  }
  if (!requestTarget) {
    send(response, 400, 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }
  if (Buffer.byteLength(requestTarget, 'utf8') > maxRequestTargetBytes) {
    send(response, 414, 'Request target too long', 'text/plain; charset=utf-8', headOnly);
    return;
  }

  // Normalize from the original request target before any server-side URL
  // interpretation can alias an unsafe path to a page, asset, or dev endpoint.
  let normalizedRequestPath: ReturnType<typeof normalizeRequestPath>;
  try {
    normalizedRequestPath = normalizeRequestPath(requestTarget);
  } catch (error) {
    send(response, 400, error instanceof UserError ? error.message : 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }
  const searchParams = new URLSearchParams(normalizedRequestPath.search);

  if (normalizedRequestPath.assetPathname === prefixBasePath(state.basePath, devClientPath)) {
    response.setHeader('cache-control', 'no-store');
    const requestedVersion = Number(searchParams.get('v'));
    const clientVersion = Number.isSafeInteger(requestedVersion) && requestedVersion >= 0
      ? requestedVersion
      : state.version;
    send(response, 200, devClient(clientVersion, state.basePath), 'text/javascript; charset=utf-8', headOnly);
    return;
  }
  if (normalizedRequestPath.assetPathname === prefixBasePath(state.basePath, devEventsPath)) {
    if (method !== 'GET') {
      response.writeHead(405, { allow: 'GET' });
      response.end();
      return;
    }
    if (eventClients.size >= maxEventClients) {
      response.writeHead(503, { 'retry-after': '5' });
      response.end();
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    response.write(': connected\n\n');
    const heartbeat = setInterval(() => {
      if (response.destroyed) return;
      try {
        response.write(': keep-alive\n\n');
      } catch {
        response.destroy();
      }
    }, 20_000);
    heartbeat.unref();
    response.once('close', () => {
      clearInterval(heartbeat);
      eventClients.delete(response);
      eventHeartbeats.delete(response);
    });
    eventClients.add(response);
    eventHeartbeats.set(response, heartbeat);
    if (searchParams.get('version') !== String(state.version)) {
      response.write(`event: update\ndata: ${state.version}\n\n`);
    }
    return;
  }

  const version = state.version;
  if (state.error) {
    send(response, 503, invalidUpdatePage(version, state.basePath), 'text/html; charset=utf-8', headOnly);
    return;
  }

  const manifest = state.manifest;
  const asset = manifest.assets.find((candidate) => candidate.urlPath === normalizedRequestPath.assetPathname);
  if (asset) {
    try {
      await sendAsset(manifest.publicDirectory, asset, manifest.basePath, response, headOnly);
    } catch (error) {
      logRequestFailure(error);
      if (response.headersSent) response.destroy();
      else send(response, 500, 'Internal server error', 'text/plain; charset=utf-8', headOnly);
    }
    return;
  }

  let resolution;
  try {
    resolution = resolveRoute(manifest, requestTarget);
  } catch (error) {
    send(response, 400, error instanceof UserError ? error.message : 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }

  if (resolution.kind === 'redirect') {
    response.writeHead(resolution.statusCode, { location: resolution.location });
    response.end();
    return;
  }

  try {
    if (resolution.kind === 'not-found') {
      const html = rewriteHtmlUrls(await renderNotFound(manifest), manifest.basePath);
      const clientPath = prefixBasePath(manifest.basePath, devClientPath);
      send(response, 404, addDevClientScript(html, version, clientPath), 'text/html; charset=utf-8', headOnly);
      return;
    }

    const html = rewriteHtmlUrls(await renderSourcePage(manifest, resolution.route.source), manifest.basePath);
    const clientPath = prefixBasePath(manifest.basePath, devClientPath);
    send(response, 200, addDevClientScript(html, version, clientPath), 'text/html; charset=utf-8', headOnly);
  } catch (error) {
    logRequestFailure(error);
    const body = state.error ? invalidUpdatePage(state.version, state.basePath) : renderFailurePage(version, state.basePath);
    send(response, state.error ? 503 : 500, body, 'text/html; charset=utf-8', headOnly);
  }
}

export async function startDevServer(
  state: DevSiteState,
  options: DevServerOptions = {},
): Promise<Server> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 3000;
  const eventClients = new Set<ServerResponse>();
  const eventHeartbeats = new Map<ServerResponse, NodeJS.Timeout>();
  let activeRequests = 0;
  const unsubscribe = state.subscribe(() => {
    for (const client of eventClients) {
      if (client.destroyed) continue;
      try {
        client.write(`event: update\ndata: ${state.version}\n\n`);
      } catch {
        client.destroy();
      }
    }
  });
  const server = createServer({
    maxHeaderSize: maxHeaderBytes,
    headersTimeout: headersTimeoutMs,
    requestTimeout: requestTimeoutMs,
    keepAliveTimeout: keepAliveTimeoutMs,
  }, (request, response) => {
    const method = request.method ?? 'GET';
    const contentLength = request.headers['content-length'];
    const hasRequestBody = request.headers['transfer-encoding'] !== undefined ||
      (contentLength !== undefined && Number(contentLength) > 0);
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD', connection: 'close' });
      response.end();
      return;
    }
    if (hasRequestBody) {
      response.writeHead(400, { connection: 'close' });
      response.end();
      return;
    }

    if (activeRequests >= maxActiveRequests) {
      response.writeHead(503, { 'retry-after': '1' });
      response.end();
      request.resume();
      return;
    }

    activeRequests++;
    void handleRequest(state, request.method ?? 'GET', request.url, response, eventClients, eventHeartbeats)
      .catch((error: unknown) => {
        console.error('Unhandled development-server request failure:', error);
        if (response.destroyed) return;
        if (response.headersSent) {
          response.destroy();
          return;
        }
        send(response, 500, 'Internal server error', 'text/plain; charset=utf-8', request.method === 'HEAD');
      })
      .finally(() => { activeRequests--; });
  });
  server.maxConnections = maxTcpConnections;

  const closeEventStreams = (): void => {
    unsubscribe();
    for (const [client, heartbeat] of eventHeartbeats) {
      clearInterval(heartbeat);
      client.end();
    }
    eventHeartbeats.clear();
    eventClients.clear();
  };
  server.once('close', closeEventStreams);
  const closeServer = server.close.bind(server);
  server.close = ((callback?: (error?: Error) => void) => {
    closeEventStreams();
    return closeServer(callback);
  }) as typeof server.close;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    unsubscribe();
    const detail = error instanceof Error ? error.message : String(error);
    const code = (error as NodeJS.ErrnoException).code;
    throw new UserError(`Could not start the development server at ${host}:${port}: ${detail}${code ? ` (${code})` : ''}.`, {
      cause: error,
      code: 'DEV_SERVER_START_FAILED',
      context: { host, port: String(port), operation: 'listen' },
    });
  }
  return server;
}
