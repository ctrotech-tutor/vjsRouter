# Deployment adapters: feasibility evaluation

**Status:** evaluation only; no host adapter, deployment API, or provider compatibility claim is implemented.

## Candidate story (hypothesis, not a confirmed requirement)

A site owner wants a vjsRouter project deployed on a selected host with reliable deep links, correct 404 status, assets, and a non-root base path, without memorizing host-specific rewrites. A different possible story is deploying request-time SSR to a platform that accepts function/event handlers rather than a long-running Node server. Those are materially different adapter products and must not be combined under one generic “adapter” feature.

No provider or deployment target has been selected for this spike. The repository's documentation website is a separate Astro deployment on Vercel; that does not validate deployment of vjsRouter output or runtime on Vercel (or any other host).

## What is already available without an adapter

The primary build output is a directory of ordinary static HTML, CSS, JavaScript, and assets. `docs/deployment.md` instructs users to publish the output directory, enable directory-index serving, configure a 404 document where supported, and test actual direct routes. The E2E test's tiny Node static server is a controlled test harness for built artifacts, not a simulation of any commercial host. For static sites, a host adapter may therefore add configuration convenience, but is not needed to make the output portable files.

The architectural plan describes a future explicit Node server mode with one reference deployment contract, then adapters after that request/render contract stabilizes. That server adapter work is not part of this static spike. A platform function adapter cannot be designed safely before there is a stable request/response contract to adapt.

## Separate candidate products

### Static-host configuration helper

A provider-specific helper could emit a small, versioned file for a named static host: publish directory, directory-index behavior, 404 document/status, a narrow canonical redirect policy, and possibly security/cache headers. It should not copy application files, rewrite arbitrary source HTML, inject an SPA fallback, or change the generated site tree. Generic deployment docs may be enough; implementation is only worthwhile if a named host has a real unsupported behavior or repeated manual-configuration cost.

### Server-runtime adapter

A server adapter would map a named platform's event/request object into a stable framework request and translate the framework response back to the platform's return shape. It must account for platform limits such as buffering versus streaming, body sizes, timeouts, concurrency, cold starts, filesystem persistence, header/cookie rules, and graceful shutdown. This requires actual platform documentation and a deployed test fixture; a local mock is not evidence of production compatibility.

These products need separate APIs, release gates, threat models, and tests. A static config helper must not drag in server code; a serverless function bundle must not make a static-only build depend on Node or platform packages.

## Threat model

Treat host configuration and platform metadata as security-sensitive input/output:

- **Routing and 404 integrity:** overly broad fallback rewrites can turn missing files into 200 pages, shadow assets, or route private paths. Test real nested paths, trailing-slash aliases, encoded characters, missing assets, and the status/body of unknown routes.
- **Path/base handling:** define whether a proxy strips a base prefix, which layer owns canonical redirects, and how encoded separators and dot segments are handled. Double-prefixing or trusting raw forwarded paths can bypass route checks.
- **Host/proxy trust:** do not trust `Host`, `Forwarded`, or `X-Forwarded-*` until the adapter knows which proxy injected them. Validate origin/protocol before deriving absolute URLs or redirects.
- **Request/response limits:** preserve bounded headers, target, body, concurrency, render time, and response size. Do not let a platform's automatic decompression, body buffering, or response streaming silently invalidate those limits.
- **Headers and secrets:** disallow header injection and hop-by-hop headers; keep environment secrets out of generated static files, bundles, and logs. Avoid writing config that unintentionally publishes the server bundle or source maps.
- **Deployment credentials/supply chain:** prefer local deterministic config generation over storing deployment tokens. If a remote deployment API is ever used, scope credentials narrowly and never print them.

## Static and deployment story

Static mode should continue to emit the same host-neutral files and remain deployable without Node. A static adapter, if justified, is optional convenience and only for a selected provider/version; users can still publish the plain output elsewhere. Do not claim that a generated config makes a site compatible with all hosts.

Server mode should first have a stable Node contract and a selected reference host. If that host cannot run the Node server directly, test a thin adapter in the real provider's preview environment, including cold start, direct dynamic routes, 404s, assets, base path, HEAD, errors, limits, and shutdown/lifecycle behavior. Keep platform-specific deployment outputs separate from the static artifact, and document unsupported host features. No such verification has been done here.

## Observability and upgrade policy

A build-time config helper should report which provider/config schema and output directory it generated; avoid hiding config changes. A server adapter should preserve request IDs, report bounded route/status/duration/bytes/error categories, and redact cookies, auth headers, query secrets, and bodies. Runtime limits and host-induced timeouts should be visible rather than swallowed by a generic 500.

Pin and document the supported provider CLI/API version, runtime/Node version, and adapter schema. Test config generation deterministically. For server adapters, run integration checks against a provider preview after platform-runtime upgrades; mock tests alone cannot validate platform semantics. Treat a provider's request event format as an external dependency and version adapter compatibility explicitly.

## Decision

Do **not** implement an adapter now. The static output already has a plain-file deployment path and the spike names no host-specific requirement; the future server adapter also lacks a stable runtime contract on this branch. Revisit only when the owner names a provider, deployment mode, concrete obstacle, and representative acceptance test. Then choose one small adapter (static config helper *or* Node server translation), verify it against the real target, and keep the neutral output and existing manual deployment instructions intact.
