# Route handlers: feasibility evaluation

**Status:** evaluation only; no handler file convention, API routing, or request/response API is implemented.

## Candidate story (hypothesis, not a confirmed product requirement)

A site publishes a read-only JSON representation of a frequently changing public catalog at `/api/catalog/[slug]`, consumed by a separate client. The caller needs meaningful JSON status/error responses rather than an HTML page. This is a deliberately narrow GET-only story; it does not imply arbitrary REST, webhooks, mutations, file uploads, middleware, or an edge runtime.

## Is a route handler necessary?

First ask whether the response can be generated as a static `.json` file at build time and served like other public assets. For build-owned content, that preserves the current static deployment contract and avoids a server API entirely. If the data changes between builds or must be read from a protected upstream at request time, a handler may be useful—but the project currently has no supported data-fetching/authentication contract, and caching/revalidation was separately evaluated and deferred. That missing data and ownership story is a blocker, not a reason to invent a generic API surface.

## Current boundary

The app scanner recognizes `page.tsx`, layouts, CSS modules, and the app-level not-found module; it has no `route.ts` convention. The route manifest and runtime distinguish static files, static pages, and explicitly opted-in SSR/hybrid page renders, but not API handlers. `renderRoute` returns a complete HTML string or `null` for not-found; it cannot return JSON, custom status, arbitrary response headers, or streams. The Node runtime accepts only GET/HEAD, rejects bodies and other methods, and generated static builds contain no server process. The existing method/body tests preserve this limit—they are not handler support.

## Minimal contract before a first slice

A route handler is not just another renderer. Before implementation, define a distinct route kind and exact contract:

- How handler paths coexist with page routes, assets, built HTML, and reserved output paths; define conflicts at build time.
- Which methods are explicitly exported, the generated `Allow` value and behavior for `HEAD`/`OPTIONS`, and whether route precedence is independent of page precedence.
- A bounded request context (`URL`, validated params, selected headers, and optionally a streamed or capped body) and a typed response (`status`, safe headers, body/content type). Never expose raw Node request/response objects as a default public API.
- Error mapping, redirects, content type, default security headers, and cache directives. A handler should not accidentally return HTML with JSON MIME or expose internal errors.
- Whether request data, cookies, auth, upstream `fetch`, and response streaming are supported. Excluding them is safer than leaving implied ambient access.

Start with GET-only if there is no mutation story. Do not smuggle server actions, request caching, arbitrary status APIs, or middleware into the same feature milestone.

## Threat model

All path params, query parameters, headers, bodies, and upstream responses are untrusted. A real implementation would need to address:

- **Input parsing:** validated path normalization, bounded target/header/body sizes, strict content-type/encoding rules, duplicate query/header semantics, malformed JSON handling, and safe treatment of chunked requests. The existing 8 KiB target and 16 KiB header limits do not replace handler-specific body limits.
- **Authorization and browser access:** default same-origin/CORS policy; no wildcard CORS by accident; explicit authn/authz before returning sensitive catalog data. Any future mutation must also address CSRF and replay, as covered in the forms/actions assessment.
- **Upstream requests:** arbitrary URL fetches create SSRF, credential forwarding, redirect, timeout, and response-size risks. Do not expose unconstrained `fetch(url)` as a handler capability; define allowlists and egress behavior if upstream access is required.
- **Response safety:** generic errors, correct MIME and `nosniff`, header allowlisting, validated redirect targets, no CRLF/header injection, and no accidental sensitive caching. Do not trust upstream content type or cache headers without policy.
- **Availability:** bound concurrent handlers, per-request wall time, body/response bytes, upstream calls, and cardinality. Avoid unbounded fan-out or serverless assumptions; define behavior on client disconnect.
- **Information exposure:** avoid logging bodies, credentials, tokens, query secrets, or high-cardinality user identifiers. Keep stack traces and internal host names out of responses.

## Static and deployment story

A static build cannot execute a dynamic handler. Static JSON can be authored/generated into the output directory and needs no Node. A request-time handler would require the isolated Node server mode and a deployment that actually runs it; no compatibility with any host/provider follows. A static project must not silently acquire Node because a route file was added. Builds should fail clearly if a handler is declared in static-only mode, or require explicit server mode with a separate route manifest; do not silently omit it.

Static generated paths and assets should remain authoritative and keep their current behavior. API path collisions with a generated page, `public/` file, 404, asset, or reserved `server/` output need deterministic diagnostics. Base-path behavior and upstream origin/CORS configuration need separate contracts. A test adapter is not evidence for production routing, proxy, TLS, or provider rewrites.

## Observability and upgrade policy

Useful server logs/metrics need route template (not raw parameter values), method, status class, duration, response bytes, bounded error category, and upstream dependency outcome. Record request IDs but redact auth headers, cookies, sensitive query values, and request/response bodies. Keep route/action labels bounded to avoid metric-cardinality attacks. Expose health/metrics endpoints only if a confirmed operator story defines their security and lifecycle.

Version the serialized handler manifest and the public request/response types. Keep method, status, header, and body semantics stable across compatible upgrades; test that unsupported methods remain 405 rather than falling through to a page. Define behavior for old compiled artifacts during rolling deploys. Add OS/Node matrix coverage and security regression tests before claiming a supported runtime contract. Do not promise adapter compatibility without provider-specific integration tests.

## Decision

Do **not** add route handlers now. The candidate endpoint is hypothetical, and build-time JSON assets may satisfy the use case without a server. If a confirmed request-time data source and owner emerge, begin with a single GET-only JSON handler in explicitly enabled Node mode, then verify route conflicts, request/response bounds, status/MIME/error semantics, and deployment behavior. Do not broaden into mutations, arbitrary upstream fetch, streaming, caching, or adapters in that slice.
