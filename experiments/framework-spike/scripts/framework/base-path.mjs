import { parseRouteSegments } from './route-graph.mjs';

export function normalizeBasePath(input = '/') {
  if (typeof input !== 'string') throw new Error('Base path must be a string.');
  if (input === '' || input === '/') return { basePath: '', baseUrl: '/', segments: [] };
  if (!input.startsWith('/') || input.startsWith('//') || /[%?#\\\u0000-\u001f\u007f]/.test(input)) {
    throw new Error('Base path must be an absolute URL path without query, fragment, percent escapes, or backslashes.');
  }
  const normalized = input.endsWith('/') ? input.slice(0, -1) : input;
  const rawSegments = normalized.slice(1).split('/');
  const segments = parseRouteSegments(rawSegments, '--base-path');
  if (segments.some((segment) => segment.kind !== 'static')) {
    throw new Error('Base path segments must be static lower-case URL slugs.');
  }
  const values = segments.map((segment) => segment.value);
  const basePath = `/${values.join('/')}`;
  return { basePath, baseUrl: `${basePath}/`, segments: values };
}
