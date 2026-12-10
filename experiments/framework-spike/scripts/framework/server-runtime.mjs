import { createReadStream } from 'node:fs';
import { access, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { normalizeRequestPath, resolveRoute } from './route-graph.mjs';

const MAX_TARGET_BYTES = 8 * 1024;
const MAX_HEADERS_BYTES = 16 * 1024;
const MAX_CONCURRENT_SSR = 32;
const SSR_TIMEOUT_MS = 10_000;
const MAX_RENDERED_HTML_BYTES = 4 * 1024 * 1024;
const textHeaders = {
  'content-type': 'text/plain; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

function sendText(response, statusCode, message, extraHeaders = {}, method = 'GET') {
  response.writeHead(statusCode, { ...textHeaders, ...extraHeaders });
  response.end(method === 'HEAD' ? undefined : message);
}

function outputFile(root, relativeOutput) {
  if (typeof relativeOutput !== 'string' || path.posix.isAbsolute(relativeOutput) || relativeOutput.includes('\\')) {
    throw new Error('The production route manifest contains an unsafe static output path.');
  }
  const target = path.resolve(root, ...relativeOutput.split('/'));
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The production route manifest contains an output path outside the static directory.');
  }
  return target;
}

function validateAssetEntry(entry) {
  if (!entry || typeof entry.pathname !== 'string' || typeof entry.output !== 'string' || typeof entry.contentType !== 'string') {
    throw new TypeError('The production route manifest contains a malformed static asset entry.');
  }
  if (!entry.pathname.startsWith('/') || entry.pathname.startsWith('//') || entry.pathname.endsWith('/')) {
    throw new Error(`The production route manifest contains an unsafe asset URL: ${entry.pathname}`);
  }
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:; charset=[a-z0-9-]+)?$/i.test(entry.contentType)) {
    throw new Error(`The production route manifest contains an unsafe asset content type for ${entry.pathname}.`);
  }
  const normalized = normalizeRequestPath(entry.pathname);
  const canonical = normalized.segments.length === 0
    ? '/'
    : `/${normalized.segments.map(encodeURIComponent).join('/')}`;
  if (canonical !== entry.pathname || /[?#]/.test(entry.pathname)) {
    throw new Error(`The production route manifest contains a non-canonical asset URL: ${entry.pathname}`);
  }
}

async function serveArtifact({ request, response, staticDirectory, file, contentType, logger, label, statusCode = 200 }) {
  try {
    await access(file, constants.R_OK);
    const [realRoot, realFile] = await Promise.all([realpath(staticDirectory), realpath(file)]);
    const realRelative = path.relative(realRoot, realFile);
    if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
      throw new Error(`${label} resolves outside the configured build directory.`);
    }
    response.writeHead(statusCode, {
      'content-type': contentType,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(realFile).on('error', (error) => {
      logger.error?.(`${label} read failed.`, error);
      if (!response.headersSent) sendText(response, 500, 'Internal server error.\n', {}, request.method);
      else response.destroy();
    }).pipe(response);
  } catch (error) {
    logger.error?.(`${label} is missing or unreadable.`, error);
    sendText(response, 500, 'Internal server error.\n', {}, request.method);
  }
}

async function serveNotFound({ request, response, staticDirectory, notFoundFile, logger }) {
  if (!notFoundFile) {
    sendText(response, 404, 'Not found.\n', {}, request.method);
    return;
  }
  await serveArtifact({
    request,
    response,
    staticDirectory,
    file: notFoundFile,
    contentType: 'text/html; charset=utf-8',
    logger,
    label: 'Built not-found page',
    statusCode: 404,
  });
}

/**
 * Start the isolated Node SSR experiment against a compiler-produced route manifest.
 * Only routes explicitly marked renderMode="ssr" may execute at request time.
 */
export function startNodeRuntime({
  manifest,
  staticDirectory,
  renderRoute,
  host = '127.0.0.1',
  port = 3000,
  logger = console,
}) {
  if (!manifest || !Array.isArray(manifest.routes) || !Array.isArray(manifest.staticRoutes)) {
    throw new TypeError('A validated route manifest is required.');
  }
  if (typeof staticDirectory !== 'string' || !path.isAbsolute(staticDirectory)) {
    throw new TypeError('staticDirectory must be an absolute path to the built static output.');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('port must be an integer from 0 through 65535.');
  if (typeof renderRoute !== 'function' && manifest.routes.some((route) => route.renderMode === 'ssr' || route.renderMode === 'hybrid')) {
    throw new TypeError('A production renderRoute function is required when the manifest contains SSR routes.');
  }

  const staticFiles = new Map(manifest.staticRoutes.map((entry) => [
    `${entry.source}\n${entry.pathname}`,
    outputFile(staticDirectory, entry.output),
  ]));
  const notFoundFile = manifest.notFound?.output
    ? outputFile(staticDirectory, manifest.notFound.output)
    : null;
  const staticAssets = new Map();
  for (const entry of manifest.staticAssets ?? []) {
    validateAssetEntry(entry);
    if (staticAssets.has(entry.pathname)) throw new Error(`Duplicate production asset URL: ${entry.pathname}`);
    staticAssets.set(entry.pathname, { ...entry, file: outputFile(staticDirectory, entry.output) });
  }

  let activeSsr = 0;
  const server = http.createServer({ maxHeaderSize: MAX_HEADERS_BYTES }, async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendText(response, 405, 'Method not allowed.\n', { allow: 'GET, HEAD', connection: 'close' }, request.method);
      return;
    }
    const contentLength = Number(request.headers['content-length'] ?? 0);
    if (!Number.isFinite(contentLength) || contentLength > 0 || request.headers['transfer-encoding']) {
      sendText(response, 413, 'Request body not accepted.\n', { connection: 'close' }, request.method);
      return;
    }
    const target = request.url ?? '';
    if (Buffer.byteLength(target) > MAX_TARGET_BYTES) {
      sendText(response, 414, 'Request target too long.\n', {}, request.method);
      return;
    }

    let normalized;
    try {
      normalized = normalizeRequestPath(target);
    } catch {
      sendText(response, 400, 'Bad request path.\n', {}, request.method);
      return;
    }

    const assetPath = normalized.segments.length === 0
      ? '/'
      : `/${normalized.segments.map(encodeURIComponent).join('/')}`;
    const asset = staticAssets.get(assetPath);
    if (asset) {
      const rawPath = target.split(/[?#]/, 1)[0];
      if (rawPath !== assetPath) {
        response.writeHead(308, { location: `${assetPath}${normalized.search}`, 'cache-control': 'no-store' });
        response.end();
        return;
      }
      await serveArtifact({
        request,
        response,
        staticDirectory,
        file: asset.file,
        contentType: asset.contentType,
        logger,
        label: `Built asset ${asset.pathname}`,
      });
      return;
    }

    let resolved;
    try {
      resolved = resolveRoute(manifest, target);
    } catch {
      sendText(response, 400, 'Bad request path.\n', {}, request.method);
      return;
    }
    if (resolved.kind === 'page' && resolved.needsRedirect) {
      response.writeHead(308, { location: `${resolved.pathname}${resolved.search}`, 'cache-control': 'no-store' });
      response.end();
      return;
    }
    if (resolved.kind === 'not-found') {
      const rawPath = target.split(/[?#]/, 1)[0];
      if (rawPath !== resolved.pathname) {
        response.writeHead(308, { location: `${resolved.pathname}${resolved.search}`, 'cache-control': 'no-store' });
        response.end();
        return;
      }
      await serveNotFound({ request, response, staticDirectory, notFoundFile, logger });
      return;
    }

    const staticFile = staticFiles.get(`${resolved.route.source}\n${resolved.pathname}`);
    if (staticFile) {
      await serveArtifact({
        request,
        response,
        staticDirectory,
        file: staticFile,
        contentType: 'text/html; charset=utf-8',
        logger,
        label: `Built route ${resolved.route.pattern}`,
      });
      return;
    }

    if (resolved.route.renderMode !== 'ssr' && resolved.route.renderMode !== 'hybrid') {
      await serveNotFound({ request, response, staticDirectory, notFoundFile, logger });
      return;
    }

    if (activeSsr >= MAX_CONCURRENT_SSR) {
      sendText(response, 503, 'Server busy.\n', { 'retry-after': '1' }, request.method);
      return;
    }
    activeSsr += 1;
    let timeout;
    const renderPromise = Promise.resolve()
      .then(() => renderRoute({ route: resolved.route, params: resolved.params, pathname: resolved.pathname }))
      .finally(() => { activeSsr -= 1; });
    try {
      const html = await Promise.race([
        renderPromise,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Object.assign(new Error('SSR render exceeded its time limit.'), { code: 'VJS_SSR_TIMEOUT' })), SSR_TIMEOUT_MS);
          timeout.unref?.();
        }),
      ]);
      if (html === null) {
        await serveNotFound({ request, response, staticDirectory, notFoundFile, logger });
        return;
      }
      if (typeof html !== 'string') throw new TypeError('SSR renderer must return an HTML string or null for not-found.');
      if (Buffer.byteLength(html) > MAX_RENDERED_HTML_BYTES) throw new Error('SSR output exceeded its size limit.');
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : html);
    } catch (error) {
      logger.error?.(`SSR render failed for ${resolved.route.pattern}.`, error);
      const timedOut = error?.code === 'VJS_SSR_TIMEOUT';
      sendText(response, timedOut ? 504 : 500, timedOut ? 'Render timed out.\n' : 'Internal server error.\n', {}, request.method);
    } finally {
      clearTimeout(timeout);
    }
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;

  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve({
        server,
        address: server.address(),
        close: () => new Promise((closeResolve, closeReject) => {
          server.close((error) => error ? closeReject(error) : closeResolve());
          server.closeIdleConnections?.();
        }),
      });
    });
  });
}
