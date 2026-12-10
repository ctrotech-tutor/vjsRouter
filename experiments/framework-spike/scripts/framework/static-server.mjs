import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);

function isContained(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function realFile(root, segments) {
  const requested = path.resolve(root, ...segments);
  if (!isContained(root, requested)) return null;

  let resolved;
  try {
    resolved = await realpath(requested);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  if (!isContained(root, resolved)) return null;

  const info = await stat(resolved);
  if (info.isDirectory()) {
    let index;
    try {
      index = await realpath(path.join(resolved, 'index.html'));
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
      throw error;
    }
    if (!isContained(root, index)) return null;
    const indexInfo = await stat(index);
    return indexInfo.isFile() ? { file: index, info: indexInfo } : null;
  }
  return info.isFile() ? { file: resolved, info } : null;
}

async function sendNotFound(root, response, method) {
  const artifact = await realFile(root, ['404.html']);
  if (!artifact) {
    response.writeHead(404, { 'x-content-type-options': 'nosniff' }).end(method === 'HEAD' ? undefined : 'Not found');
    return;
  }
  response.writeHead(404, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': artifact.info.size,
    'x-content-type-options': 'nosniff',
  });
  if (method === 'HEAD') response.end();
  else createReadStream(artifact.file).pipe(response);
}

export async function createStaticServer(outputDirectory, { host = '127.0.0.1', port = 0 } = {}) {
  const root = await realpath(path.resolve(outputDirectory));
  const rootInfo = await stat(root);
  if (!rootInfo.isDirectory()) throw new Error(`Static output is not a directory: ${outputDirectory}`);

  const server = createServer(async (request, response) => {
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD', 'x-content-type-options': 'nosniff' }).end();
      return;
    }

    try {
      const requestTarget = request.url ?? '/';
      if (!requestTarget.startsWith('/') || requestTarget.startsWith('//')) {
        response.writeHead(400).end();
        return;
      }
      const rawPath = new URL(requestTarget, 'http://static.invalid').pathname;
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        response.writeHead(400).end();
        return;
      }
      if (/[\\\u0000-\u001f\u007f]/.test(decodedPath)) {
        response.writeHead(400).end();
        return;
      }
      const segments = decodedPath.split('/').filter(Boolean);
      if (segments.some((segment) => segment === '.' || segment === '..')) {
        response.writeHead(400).end();
        return;
      }

      const file = await realFile(root, segments);
      if (!file) {
        await sendNotFound(root, response, method);
        return;
      }
      response.writeHead(200, {
        'content-type': contentTypes.get(path.extname(file.file).toLowerCase()) ?? 'application/octet-stream',
        'content-length': file.info.size,
        'x-content-type-options': 'nosniff',
      });
      if (method === 'HEAD') response.end();
      else createReadStream(file.file).pipe(response);
    } catch {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Could not determine the static server address.');
  }
  return { server, origin: `http://${host}:${address.port}` };
}

export function closeStaticServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}
