import path from 'node:path';

const staticSegmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const windowsReservedSegment = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const rank = { static: 0, parameter: 1, catchAll: 2 };

function isSafeStaticSegment(value) {
  return staticSegmentPattern.test(value) && !windowsReservedSegment.test(value);
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function parseRouteSegments(rawSegments, source = '<route>') {
  const names = new Set();
  const segments = rawSegments.map((raw, index) => {
    let match = raw.match(/^\[([a-z][a-z0-9]*)\]$/);
    if (match) {
      const name = match[1];
      if (names.has(name)) throw new Error(`${source}: route parameter "${name}" is repeated.`);
      names.add(name);
      return { kind: 'parameter', name };
    }

    match = raw.match(/^\[\.\.\.([a-z][a-z0-9]*)\]$/);
    if (match) {
      const name = match[1];
      if (names.has(name)) throw new Error(`${source}: route parameter "${name}" is repeated.`);
      if (index !== rawSegments.length - 1) throw new Error(`${source}: catch-all route segment must be last.`);
      names.add(name);
      return { kind: 'catchAll', name };
    }

    if (!isSafeStaticSegment(raw)) {
      throw new Error(`${source}: invalid static route segment "${raw}".`);
    }
    return { kind: 'static', value: raw };
  });

  return segments;
}

export function routePattern(segments) {
  if (segments.length === 0) return '/';
  const parts = segments.map((segment) => {
    if (segment.kind === 'static') return segment.value;
    if (segment.kind === 'parameter') return `[${segment.name}]`;
    return `[...${segment.name}]`;
  });
  return `/${parts.join('/')}/`;
}

function signature(route) {
  return route.segments.map((segment) => {
    if (segment.kind === 'static') return `s:${segment.value}`;
    if (segment.kind === 'parameter') return 'p:*';
    return 'c:*';
  }).join('/');
}

export function compareRouteSpecificity(left, right) {
  const sharedLength = Math.min(left.segments.length, right.segments.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const a = left.segments[index];
    const b = right.segments[index];
    const rankDifference = rank[a.kind] - rank[b.kind];
    if (rankDifference !== 0) return rankDifference;
    if (a.kind === 'static' && b.kind === 'static') {
      const valueDifference = compare(a.value, b.value);
      if (valueDifference !== 0) return valueDifference;
    }
  }
  if (left.segments.length !== right.segments.length) return left.segments.length - right.segments.length;
  return compare(left.source, right.source);
}

export function orderRouteDefinitions(definitions) {
  const seen = new Map();
  for (const route of definitions) {
    const key = signature(route);
    const previous = seen.get(key);
    if (previous) {
      throw new Error(`Ambiguous route patterns "${previous.pattern}" (${previous.source}) and "${route.pattern}" (${route.source}).`);
    }
    seen.set(key, route);
  }
  return [...definitions].sort(compareRouteSpecificity);
}

export function normalizeRequestPath(requestTarget) {
  if (typeof requestTarget !== 'string' || !requestTarget.startsWith('/') || requestTarget.startsWith('//')) {
    throw new Error('Request target must begin with one slash.');
  }
  const rawPath = requestTarget.split(/[?#]/, 1)[0] || '/';
  const rawSegments = rawPath.split('/').filter(Boolean);
  const segments = rawSegments.map((raw) => {
    let segment;
    try {
      segment = decodeURIComponent(raw);
    } catch (cause) {
      throw new Error(`Malformed percent escape in route segment "${raw}".`, { cause });
    }
    if (segment === '.' || segment === '..' || /[\/\\\u0000-\u001f\u007f]/.test(segment)) {
      throw new Error(`Unsafe route segment "${raw}".`);
    }
    return segment;
  });
  const queryIndex = requestTarget.indexOf('?');
  const hashIndex = requestTarget.indexOf('#');
  const search = queryIndex >= 0 && (hashIndex < 0 || queryIndex < hashIndex)
    ? requestTarget.slice(queryIndex, hashIndex < 0 ? undefined : hashIndex)
    : '';
  const hash = hashIndex >= 0 ? requestTarget.slice(hashIndex) : '';
  const canonical = segments.length === 0 ? '/' : `/${segments.map(encodeURIComponent).join('/')}/`;
  return { segments, canonical, search, hash };
}

function matchRoute(route, requestSegments) {
  const params = {};
  let requestIndex = 0;
  for (const segment of route.segments) {
    if (segment.kind === 'catchAll') {
      const rest = requestSegments.slice(requestIndex);
      if (rest.length === 0) return null;
      params[segment.name] = rest;
      requestIndex = requestSegments.length;
      break;
    }
    const actual = requestSegments[requestIndex];
    if (actual === undefined) return null;
    if (segment.kind === 'static' && segment.value !== actual) return null;
    if (segment.kind === 'parameter') params[segment.name] = actual;
    requestIndex += 1;
  }
  return requestIndex === requestSegments.length ? params : null;
}

function validateGeneratedValue(name, value, source) {
  if (typeof value !== 'string' || !isSafeStaticSegment(value)) {
    throw new Error(`${source}: generated route parameter "${name}" must be a portable lower-case URL segment; received ${JSON.stringify(value)}.`);
  }
  return value;
}

export function expandStaticRoute(route, parameterSets) {
  const dynamicSegments = route.segments.filter((segment) => segment.kind !== 'static');
  const names = dynamicSegments.map((segment) => segment.name);
  const expanded = [];

  for (const params of parameterSets) {
    if (typeof params !== 'object' || params === null || Array.isArray(params)) {
      throw new Error(`${route.source}: generateStaticParams() must return plain objects.`);
    }
    const keys = Object.keys(params).sort(compare);
    if (keys.length !== names.length || names.some((name) => !keys.includes(name))) {
      throw new Error(`${route.source}: generated parameter keys must be exactly: ${names.join(', ')}.`);
    }

    const normalizedParams = Object.fromEntries(keys.map((name) => [name, params[name]]));
    const concreteSegments = [];
    for (const segment of route.segments) {
      if (segment.kind === 'static') {
        concreteSegments.push(segment.value);
      } else if (segment.kind === 'parameter') {
        concreteSegments.push(validateGeneratedValue(segment.name, normalizedParams[segment.name], route.source));
      } else {
        const values = normalizedParams[segment.name];
        if (!Array.isArray(values) || values.length === 0) {
          throw new Error(`${route.source}: catch-all parameter "${segment.name}" must be a non-empty array of URL segments.`);
        }
        for (const value of values) concreteSegments.push(validateGeneratedValue(segment.name, value, route.source));
      }
    }

    const pathname = concreteSegments.length === 0 ? '/' : `/${concreteSegments.map(encodeURIComponent).join('/')}/`;
    const output = path.posix.join(...concreteSegments, 'index.html');
    expanded.push({
      pathname,
      output,
      source: route.source,
      params: normalizedParams,
      pattern: route.pattern,
      definition: route,
    });
  }
  return expanded;
}

export function createRouteManifest(definitions) {
  const routes = orderRouteDefinitions(definitions);
  const staticRoutes = routes.flatMap((route) => expandStaticRoute(route, route.staticParams));
  staticRoutes.sort((left, right) => compare(left.pathname, right.pathname) || compare(left.source, right.source));

  const generatedPaths = new Map();
  for (const route of staticRoutes) {
    const previous = generatedPaths.get(route.pathname);
    if (previous) {
      throw new Error(`Static output collision at "${route.pathname}" between ${previous.source} and ${route.source}.`);
    }
    generatedPaths.set(route.pathname, route);
  }
  return { version: 1, routes, staticRoutes };
}

export function resolveRoute(manifest, requestTarget) {
  const normalized = normalizeRequestPath(requestTarget);
  for (const route of manifest.routes) {
    const params = matchRoute(route, normalized.segments);
    if (params === null) continue;
    return {
      kind: 'page',
      route,
      params,
      pathname: normalized.canonical,
      search: normalized.search,
      hash: normalized.hash,
      needsRedirect: normalized.canonical !== requestTarget.split(/[?#]/, 1)[0],
    };
  }
  return {
    kind: 'not-found',
    pathname: normalized.canonical,
    search: normalized.search,
    needsRedirect: normalized.canonical !== requestTarget.split(/[?#]/, 1)[0],
  };
}

export function serializeRouteManifest(manifest) {
  const serializable = {
    version: manifest.version,
    routes: manifest.routes.map(({ pattern, source, segments, layouts, renderMode }) => ({ pattern, source, segments, layouts, renderMode: renderMode ?? 'static' })),
    staticRoutes: manifest.staticRoutes.map(({ pathname, output, source, params, pattern }) => ({ pathname, output, source, params, pattern })),
  };
  return `${JSON.stringify(serializable, null, 2)}\n`;
}
