import { UserError } from '../errors.ts';
import type { RouteEntry, SiteManifest } from '../types.ts';

const internalOrigin = 'http://vjs-router.invalid';

export interface NormalizedRequestPath {
  /** Canonical page-route pathname (non-root routes end in a slash). */
  readonly pathname: string;
  /** Canonicalized path for an exact public-asset match; preserves a trailing slash. */
  readonly assetPathname: string;
  readonly search: string;
  readonly hash: string;
  readonly needsRedirect: boolean;
}

export type RouteResolution =
  | { readonly kind: 'page'; readonly route: RouteEntry }
  | { readonly kind: 'redirect'; readonly statusCode: 308; readonly location: string; readonly route: RouteEntry }
  | { readonly kind: 'not-found'; readonly pathname: string };

export function normalizeRequestPath(requestTarget: string): NormalizedRequestPath {
  if (!requestTarget.startsWith('/') || requestTarget.startsWith('//')) {
    throw new UserError('Expected a request path beginning with a single slash.', {
      code: 'INVALID_ROUTE_PATH', context: { requestTarget, reason: 'leading-slash' },
    });
  }

  const rawPath = requestTarget.split(/[?#]/, 1)[0] ?? '/';
  const segments: string[] = [];
  for (const rawSegment of rawPath.slice(1).split('/')) {
    if (rawSegment === '') continue;

    let segment: string;
    try {
      segment = decodeURIComponent(rawSegment);
    } catch (error) {
      throw new UserError(`Malformed percent escape in route path segment "${rawSegment}".`, {
        cause: error,
        code: 'INVALID_ROUTE_PATH',
        context: { requestTarget, segment: rawSegment, reason: 'malformed-percent-escape' },
      });
    }

    if (segment === '.' || segment === '..' || /[\/\\\u0000-\u001f\u007f]/.test(segment)) {
      throw new UserError(`Unsafe route path segment "${rawSegment}".`, {
        code: 'INVALID_ROUTE_PATH',
        context: { requestTarget, segment: rawSegment, reason: 'unsafe-segment' },
      });
    }
    segments.push(segment);
  }

  let url: URL;
  try {
    url = new URL(requestTarget, internalOrigin);
  } catch (error) {
    throw new UserError('The request path is not a valid URL.', {
      cause: error,
      code: 'INVALID_ROUTE_PATH',
      context: { requestTarget, reason: 'invalid-url' },
    });
  }
  if (url.origin !== internalOrigin) throw new UserError('Cross-origin request paths are not valid routes.', {
    code: 'INVALID_ROUTE_PATH', context: { requestTarget, reason: 'cross-origin' },
  });

  const encodedSegments = segments.map(encodeURIComponent);
  const assetPathname = encodedSegments.length === 0
    ? '/'
    : `/${encodedSegments.join('/')}${rawPath.endsWith('/') ? '/' : ''}`;
  const routeSegments = segments.at(-1) === 'index.html' ? segments.slice(0, -1) : segments;
  const pathname = routeSegments.length === 0
    ? '/'
    : `/${routeSegments.map(encodeURIComponent).join('/')}/`;

  return {
    pathname,
    assetPathname,
    search: url.search,
    hash: url.hash,
    needsRedirect: rawPath !== pathname,
  };
}

export function resolveRoute(manifest: SiteManifest, requestTarget: string): RouteResolution {
  const normalized = normalizeRequestPath(requestTarget);
  const route = manifest.routes.find((candidate) => candidate.pathname === normalized.pathname);
  if (!route) return { kind: 'not-found', pathname: normalized.pathname };
  if (!normalized.needsRedirect) return { kind: 'page', route };

  return {
    kind: 'redirect',
    statusCode: 308,
    location: `${normalized.pathname}${normalized.search}`,
    route,
  };
}
