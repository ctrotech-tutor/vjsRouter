# Caching and revalidation: feasibility evaluation

**Status:** evaluation only; no render cache, invalidation API, or revalidation behavior is implemented.

## Candidate story (hypothesis, not a confirmed product requirement)

A public, request-rendered event page is requested repeatedly, while its event details change periodically. The operator wants to reduce repeated server rendering and keep published updates fresh without rebuilding the entire site. This intentionally excludes personalized pages and authenticated data.

## Two separate mechanisms

“Caching” here could mean either:

1. **HTTP response caching:** browsers or an explicitly configured intermediary reuse a response according to HTTP cache directives, validators, and variation rules.
2. **Framework render/data caching:** the app process or shared service stores renderer/data results and serves them to later requests, with its own key, TTL, invalidation and storage lifecycle.

These are not interchangeable. `Cache-Control: no-store` on a response does not describe an internal data cache; a framework cache hit does not automatically make an HTTP response safe for a CDN. Do not ship both behind one vague `revalidate` setting.

## Current boundary and evidence

The experimental Node runtime currently sends `Cache-Control: no-store` on generated HTML and request-rendered HTML. It has no cache key, invalidation signal, request data API, ETag/Last-Modified contract, or revalidation scheduler. Static generated files are served as built artifacts; an SSR/hybrid generated pathname is authoritative and bypasses request-time `isNotFound`, so it is not revalidated. Static-only builds remain build-time output with no server.

The renderer receives route, decoded params, and canonical pathname, but no request object, query parameters, cookies, or headers. This narrows the current visible input surface, but is not a proof that output is cache-safe: route code/metadata can still consult time or external state, and a future request-data API would change the key and privacy model. Query strings are preserved for canonical redirects but are not part of the renderer arguments. A future contract must explicitly either include query inputs in both rendering and cache keys or state that they do not affect output.

## Cache-safety and threat model

Before caching any output, define the data classification and all output-affecting inputs. A key based only on pathname can leak user-specific content or serve the wrong representation if output varies by cookies, authorization, host, locale, query, headers, feature flags, or downstream data. `Vary` and shared-cache directives need deliberate, tested semantics; forwarding arbitrary request headers into a cache key is not a safe default.

Other risks that need explicit controls include:

- **Poisoning/canonicalization:** only key normalized routes and validated parameters; define query ordering/duplicate semantics, host trust, and any locale variation. Do not let attacker-controlled headers or aliases create cross-user cache entries.
- **Staleness and invalidation:** specify maximum stale time, refresh failures, purging, and behavior when source data changes. A stale error or a false cached `isNotFound` result can be user-visible and hard to diagnose.
- **Resource exhaustion:** bound entry count and bytes, individual response size, key length, and TTL range; prevent unbounded path cardinality. A cache miss must still respect the existing SSR concurrency/deadline limits.
- **Stampedes and failures:** define in-flight request coalescing, refresh concurrency, timeout behavior, and whether stale content may be served on refresh error. Ensure a failed/partial render never poisons the cache.
- **Privacy and observability:** never cache personalized output in a shared cache by default. Do not log sensitive key dimensions or content. Track hit/miss/stale/refresh/error/eviction counts and cache age without recording user data.

## Deployment and static-output story

A static-only site has no runtime cache or invalidation service; its generated HTML changes on rebuild and should retain its existing deploy semantics. If the story is public SSR, a future runtime can initially choose a process-local bounded cache, but that means each instance has separate entries, restarts clear them, and there is no cross-instance purge. A shared cache introduces an external dependency, credentials, network failure modes, and a provider-specific operations contract. CDN caching requires a separately tested deployment adapter; the Node fixture does not establish CDN or host behavior.

Hybrid generated files should remain authoritative unless a separate static-path revalidation design is accepted. Do not silently reinterpret `isNotFound` as revalidation or let a request cache override already-built files. Any cache opt-in should be route-scoped and explicit, with a safe no-store default for dynamic or unknown variation.

## Observability and upgrade policy

At minimum, a useful future contract needs route-level hit/miss/stale status, cache age, refresh duration/outcome, eviction, origin-render duration, and cache/backend errors. Metrics should have bounded-cardinality labels; avoid raw route values, query strings, and user identifiers. Responses should expose only intentional cache status metadata and must not disclose internal keys.

Version cache keys by build/schema or otherwise make deployment upgrades safe. Define whether a new deployment purges, namespaces, or tolerates old entries; test rolling deploys where old and new code share a store. Document stale-if-error semantics and invalidate behavior before adding tags or mutation-driven purges. On supported dependency/runtime upgrades, verify HTTP headers, key normalization, cache isolation and expiry semantics.

## Decision

Do **not** implement caching or revalidation now. The candidate story is hypothetical, no request/data/cache API exists, and safe freshness semantics cannot be inferred from route params alone. Preserve current `no-store` response behavior and static generated-file authority. Revisit after a concrete public-data use case specifies freshness and deployment topology; start by evaluating an explicitly opted-in process-local HTTP response cache with bounded storage and a no-store default, not a generalized cache/tag/revalidation API.
