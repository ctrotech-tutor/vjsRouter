import { readFile } from 'node:fs/promises';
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

const origin = 'http://vjs-router.invalid';
const devClientPath = '/__vjsrouter/client.js';
const devEventsPath = '/__vjsrouter/events';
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
  const assetPath = path.join(publicDirectory, asset.source);
  let bytes = await readFile(assetPath);
  const extension = path.extname(asset.source).toLowerCase();
  if (extension === '.css' && basePath !== '/') {
    bytes = Buffer.from(rewriteCssUrls(bytes.toString('utf8'), basePath));
  }
  const contentType = contentTypes[extension] ?? 'application/octet-stream';
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': bytes.byteLength,
    'x-content-type-options': 'nosniff',
  });
  response.end(headOnly ? undefined : bytes);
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
    response.writeHead(405, { allow: 'GET, HEAD' });
    response.end();
    return;
  }
  if (!requestTarget) {
    send(response, 400, 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }

  let url: URL;
  try {
    url = new URL(requestTarget, origin);
  } catch {
    send(response, 400, 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }
  if (!requestTarget.startsWith('/') || requestTarget.startsWith('//') || url.origin !== origin) {
    send(response, 400, 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }

  // Validate the original request target before URL parsing can normalize encoded
  // dot segments. Otherwise an unsafe path could be rewritten to a valid asset
  // or development endpoint before route resolution gets a chance to reject it.
  try {
    normalizeRequestPath(requestTarget);
  } catch (error) {
    send(response, 400, error instanceof UserError ? error.message : 'Bad request', 'text/plain; charset=utf-8', headOnly);
    return;
  }

  if (url.pathname === prefixBasePath(state.basePath, devClientPath)) {
    response.setHeader('cache-control', 'no-store');
    const requestedVersion = Number(url.searchParams.get('v'));
    const clientVersion = Number.isSafeInteger(requestedVersion) && requestedVersion >= 0
      ? requestedVersion
      : state.version;
    send(response, 200, devClient(clientVersion, state.basePath), 'text/javascript; charset=utf-8', headOnly);
    return;
  }
  if (url.pathname === prefixBasePath(state.basePath, devEventsPath)) {
    if (method !== 'GET') {
      response.writeHead(405, { allow: 'GET' });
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
    if (url.searchParams.get('version') !== String(state.version)) {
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
  const asset = manifest.assets.find((candidate) => candidate.urlPath === url.pathname);
  if (asset) {
    try {
      await sendAsset(manifest.publicDirectory, asset, manifest.basePath, response, headOnly);
    } catch (error) {
      console.error(`Could not read public asset ${asset.source}:`, error);
      send(response, 500, 'Internal server error', 'text/plain; charset=utf-8', headOnly);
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
    console.error(error);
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
  const server = createServer((request, response) => {
    void handleRequest(state, request.method ?? 'GET', request.url, response, eventClients, eventHeartbeats);
  });
  server.once('close', () => {
    unsubscribe();
    for (const [client, heartbeat] of eventHeartbeats) {
      clearInterval(heartbeat);
      client.end();
    }
    eventHeartbeats.clear();
    eventClients.clear();
  });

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
    throw error;
  }
  return server;
}
