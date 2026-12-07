import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { UserError } from '../errors.ts';
import { renderNotFound, renderSourcePage } from '../html/render.ts';
import { resolveRoute } from '../routes/resolve.ts';
import type { AssetEntry, SiteManifest } from '../types.ts';

const origin = 'http://vjs-router.invalid';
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
  projectRoot: string,
  asset: AssetEntry,
  response: ServerResponse,
  headOnly: boolean,
): Promise<void> {
  const assetPath = path.join(projectRoot, 'public', asset.source);
  const bytes = await readFile(assetPath);
  const contentType = contentTypes[path.extname(asset.source).toLowerCase()] ?? 'application/octet-stream';
  response.writeHead(200, {
    'content-type': contentType,
    'content-length': bytes.byteLength,
    'x-content-type-options': 'nosniff',
  });
  response.end(headOnly ? undefined : bytes);
}

async function handleRequest(
  projectRoot: string,
  manifest: SiteManifest,
  method: string,
  requestTarget: string | undefined,
  response: ServerResponse,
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

  const asset = manifest.assets.find((candidate) => candidate.urlPath === url.pathname);
  if (asset) {
    try {
      await sendAsset(projectRoot, asset, response, headOnly);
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
      const html = await renderNotFound(projectRoot, manifest);
      send(response, 404, html, 'text/html; charset=utf-8', headOnly);
      return;
    }

    const html = await renderSourcePage(projectRoot, manifest, resolution.route.source);
    send(response, 200, html, 'text/html; charset=utf-8', headOnly);
  } catch (error) {
    console.error(error);
    send(response, 500, 'Internal server error', 'text/plain; charset=utf-8', headOnly);
  }
}

export async function startDevServer(
  projectRoot: string,
  manifest: SiteManifest,
  options: DevServerOptions = {},
): Promise<Server> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 3000;
  const server = createServer((request, response) => {
    void handleRequest(projectRoot, manifest, request.method ?? 'GET', request.url, response);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}
