import path from 'node:path';

const staticSegmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const parameterNamePattern = /^[a-z][a-z0-9]*$/;
const windowsReservedSegment = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
const segmentRank = { static: 0, parameter: 1, catchAll: 2 };

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function isSafeStaticSegment(value) {
  return staticSegmentPattern.test(value) && !windowsReservedSegment.test(value);
}

function assertSafeSourcePath(source, label) {
  if (typeof source !== 'string' || source.length === 0 || source.startsWith('/')
    || /^[a-z]:/i.test(source) || source.includes('\\') || /[\u0000-\u001f\u007f]/.test(source)
    || source.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new TypeError(`${label} must be a normalized project-relative source path.`);
  }
}

function describeValue(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null) return 'null';
  return typeof value;
}

export function parseRouteSegments(rawSegments, source = '<route>') {
  if (!Array.isArray(rawSegments)) throw new TypeError(`${source}: route segments must be an array.`);
  const names = new Set();
  return rawSegments.map((raw, index) => {
    if (typeof raw !== 'string') throw new TypeError(`${source}: route segment ${index} must be a string.`);

    let match = raw.match(/^\[\.\.\.([a-z][a-z0-9]*)\]$/);
    if (match) {
      const name = match[1];
      if (names.has(name)) throw new Error(`${source}: route parameter "${name}" is repeated.`);
      if (index !== rawSegments.length - 1) throw new Error(`${source}: catch-all route segment must be last.`);
      names.add(name);
      return { kind: 'catchAll', name };
    }

    match = raw.match(/^\[([a-z][a-z0-9]*)\]$/);
    if (match) {
      const name = match[1];
      if (names.has(name)) throw new Error(`${source}: route parameter "${name}" is repeated.`);
      names.add(name);
      return { kind: 'parameter', name };
    }

    if (!isSafeStaticSegment(raw)) {
      throw new Error(`${source}: invalid static route segment "${raw}".`);
    }
    return { kind: 'static', value: raw };
  });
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

function routeSignature(route) {
  return route.segments.map((segment) => {
    if (segment.kind === 'static') return `s:${segment.value}`;
    if (segment.kind === 'parameter') return 'p:*';
    return 'c:*';
  }).join('/');
}

function compareRouteSpecificity(left, right) {
  const sharedLength = Math.min(left.segments.length, right.segments.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const a = left.segments[index];
    const b = right.segments[index];
    const rankDifference = segmentRank[a.kind] - segmentRank[b.kind];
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
  const routes = definitions.map((definition) => {
    assertSafeSourcePath(definition.source, 'Each route definition');
    const segments = parseRouteSegments(definition.rawSegments, definition.source);
    const layouts = definition.layouts ?? [];
    if (!Array.isArray(layouts)) {
      throw new TypeError(`${definition.source}: route layouts must be an array of source paths.`);
    }
    for (const source of layouts) assertSafeSourcePath(source, `${definition.source}: each layout`);
    const route = { ...definition, layouts: [...layouts], segments, pattern: routePattern(segments) };
    const signature = routeSignature(route);
    const previous = seen.get(signature);
    if (previous) {
      throw new Error(`Ambiguous route patterns "${previous.pattern}" (${previous.source}) and "${route.pattern}" (${route.source}).`);
    }
    seen.set(signature, route);
    return route;
  });
  return routes.sort(compareRouteSpecificity);
}

function parameterNames(segments) {
  return segments.filter((segment) => segment.kind !== 'static').map((segment) => segment.name);
}

function validateParameterSet(route, params) {
  if (typeof params !== 'object' || params === null || Array.isArray(params)
    || (Object.getPrototypeOf(params) !== Object.prototype && Object.getPrototypeOf(params) !== null)) {
    throw new Error(`${route.source}: generateStaticParams() entries must be plain objects.`);
  }
  const names = parameterNames(route.segments);
  const ownKeys = Reflect.ownKeys(params);
  const keys = ownKeys.filter((key) => typeof key === 'string').sort(compare);
  if (keys.length !== ownKeys.length || keys.length !== names.length || names.some((name) => !keys.includes(name))) {
    throw new Error(`${route.source}: generated parameter keys must be exactly: ${names.join(', ')}.`);
  }

  const normalized = {};
  for (const name of names.sort(compare)) {
    const segment = route.segments.find((candidate) => candidate.kind !== 'static' && candidate.name === name);
    const value = params[name];
    if (segment.kind === 'parameter') {
      if (typeof value !== 'string' || !isSafeStaticSegment(value)) {
        throw new Error(`${route.source}: generated route parameter "${name}" must be a portable lower-case URL segment; received ${describeValue(value)}.`);
      }
      normalized[name] = value;
      continue;
    }

    if (!Array.isArray(value) || value.length === 0) {
      throw new Error(`${route.source}: catch-all parameter "${name}" must be a non-empty array of URL segments.`);
    }
    normalized[name] = value.map((part) => {
      if (typeof part !== 'string' || !isSafeStaticSegment(part)) {
        throw new Error(`${route.source}: catch-all parameter "${name}" must contain only portable lower-case URL segments; received ${describeValue(part)}.`);
      }
      return part;
    });
  }
  return normalized;
}

export function expandStaticRoute(route, parameterSets = [{}]) {
  if (!Array.isArray(parameterSets) || parameterSets.length === 0) {
    throw new Error(`${route.source}: generateStaticParams() must return a non-empty array.`);
  }
  const names = parameterNames(route.segments);
  if (names.length === 0 && parameterSets.length !== 1) {
    throw new Error(`${route.source}: a static route can generate only one output path.`);
  }

  return parameterSets.map((params) => {
    const normalizedParams = validateParameterSet(route, params);
    const concreteSegments = [];
    for (const segment of route.segments) {
      if (segment.kind === 'static') concreteSegments.push(segment.value);
      else if (segment.kind === 'parameter') concreteSegments.push(normalizedParams[segment.name]);
      else concreteSegments.push(...normalizedParams[segment.name]);
    }
    const pathname = concreteSegments.length === 0
      ? '/'
      : `/${concreteSegments.map(encodeURIComponent).join('/')}/`;
    const output = path.posix.join(...concreteSegments, 'index.html');
    return {
      pathname,
      output,
      source: route.source,
      params: normalizedParams,
      pattern: route.pattern,
      segments: concreteSegments,
      layouts: route.layouts,
      pageModule: route.pageModule,
    };
  });
}

export function createRouteManifest(definitions) {
  const routes = orderRouteDefinitions(definitions);
  const staticRoutes = routes.flatMap((route) => expandStaticRoute(route, route.staticParams ?? [{}]));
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
    if (segment === '.' || segment === '..' || /[\/\\\u0000-\u001f\u007f-\u009f]/.test(segment)) {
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
    hash: normalized.hash,
    needsRedirect: normalized.canonical !== requestTarget.split(/[?#]/, 1)[0],
  };
}

export function serializeRouteManifest(manifest) {
  const serializable = {
    version: manifest.version,
    routes: manifest.routes.map(({ pattern, source, segments, layouts }) => ({ pattern, source, segments, layouts })),
    staticRoutes: manifest.staticRoutes.map(({ pathname, output, source, params, pattern }) => ({ pathname, output, source, params, pattern })),
    notFound: manifest.notFound ? { source: manifest.notFound.source, layouts: manifest.notFound.layouts } : null,
  };
  return `${JSON.stringify(serializable, null, 2)}\n`;
}

export function outputFor(outputDirectory, segments) {
  if (typeof outputDirectory !== 'string' || !path.isAbsolute(outputDirectory)) {
    throw new TypeError('outputDirectory must be an absolute path.');
  }
  if (!Array.isArray(segments) || segments.some((segment) => typeof segment !== 'string' || !isSafeStaticSegment(segment))) {
    throw new Error('Route output segments must be safe portable URL segments.');
  }
  const root = path.resolve(outputDirectory);
  const target = path.resolve(root, ...segments, 'index.html');
  const relative = path.relative(root, target);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Unsafe output path generated for route: ${target}`);
  }
  return target;
}
