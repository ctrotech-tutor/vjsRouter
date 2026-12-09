# TSX application framework spike

This is a disposable architecture experiment, not product code or a public API. It tests React/TSX with Vite's CSS build pipeline, file-based route discovery, nested layouts, static parameter generation, and static HTML rendering. It also has a Preact-compat build so a lighter runtime can be compared against the same source fixture.

## Run

```sh
npm ci
npm run check
npm test
npm run test:preact
```

The app tree contains a root route, a nested docs layout, and `/docs/[slug]/` generated from `generateStaticParams()`. Both builds emit directory-index HTML and a hashed CSS asset. Complete `<html>` documents are rendered for all routes; stylesheet links are placed in `<head>` in the initial response, not injected by browser JavaScript. The output includes no client JavaScript.

## Questions this spike tests

- Can Vite load TSX modules for a small static renderer without us writing a compiler or bundler?
- Can CSS imported by the build graph be emitted and linked before first paint?
- Are nested layouts and finite dynamic route generation understandable with a compact contract?
- Does a lighter Preact-compatible renderer materially improve build speed or output for this static use case?
- Can the static output preserve normal browser URLs and direct deep links?

## Initial evidence

On the Arena sandbox (Node 22.22.3), five alternating local builds per renderer took 0.393–0.562 seconds for React and 0.383–0.537 seconds for Preact. The medians were 0.410 seconds and 0.431 seconds respectively; this fixture shows no meaningful build-time win for Preact. Both produce the same four routes and 1,159-byte CSS asset; generated HTML differs only in a charset attribute's casing. For a static-only output, neither renderer ships browser JavaScript. React remains the leading candidate because its ecosystem matches the Next-inspired direction, while Preact is a viable smaller-runtime candidate if client hydration becomes important. This is not a hydration or large-site comparison.

The generated HTML files total about 2.9 KiB. These tiny synthetic numbers are not scale claims or comparisons against Astro, Next, or Vite; they only show the pipeline is not obviously slow at this fixture size. `npm audit` reported zero vulnerabilities at the time of the spike.

The CSS-link-before-body test validates the emitted document contract but does not prove browser paint timing. I attempted to launch bundled headless Chromium for a throttled-network test; it exits before startup because this sandbox lacks the system library `libnspr4.so`. I did not add a large browser binary or OS-library workaround to the prototype. A real-browser first-paint test remains required in CI or another environment with browser prerequisites. Local static-server smoke tests returned 200 for the four generated routes and CSS asset.

## Deliberate limits

No client hydration, browser router, server rendering, data fetching, error/loading boundaries, React Server Components, aliases, catch-all routes, base-path support, transactional output, or production-grade diagnostics. Preact is exercised through its React-compat alias, not as a separate public type/API contract. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
