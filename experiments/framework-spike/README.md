# TSX application framework spike

This is a disposable architecture experiment, not product code or a public API. It tests a small combination of React/TSX, Vite's CSS build pipeline, file-based route discovery, nested layouts, static parameter generation, and static HTML rendering.

## Run

```sh
npm ci
npm run check
npm run build
npm test
```

The app tree contains a root route, a nested docs layout, and `/docs/[slug]/` generated from `generateStaticParams()`. The build emits directory-index HTML and hashed CSS. A complete `<html>` document is rendered for each route; stylesheet links are placed in `<head>` in the initial response, not injected by browser JavaScript. The generated site includes no client JavaScript.

## Questions this spike tests

- Can Vite load TSX modules for a small static renderer without us writing a compiler or bundler?
- Can CSS imported into the build graph be emitted and linked before first paint?
- Are nested layouts and finite dynamic route generation understandable with a compact contract?
- Can the static output preserve normal browser URLs and direct deep links?

## Initial evidence

On the Arena sandbox (Node 22.22.3), five consecutive local builds of this four-route fixture took 0.406–0.420 seconds each after dependencies were installed. The emitted CSS is 1,159 bytes and the generated HTML files total about 2.9 KiB. This is a tiny synthetic fixture, not a performance claim or a comparison against Astro/Next/Vite; it only confirms that the proposed pipeline is not obviously slow at this scale. `npm audit` reported zero vulnerabilities at the time of the spike.

The production output has four complete HTML documents and one stylesheet, with no browser JavaScript. This is strong evidence for static TSX rendering, nested layouts, finite dynamic generation, and initial-document CSS linking. It does not prove browser paint timing; the CSS-link-before-body check validates the output contract, while a Playwright test remains a later requirement when a browser binary is available.

## Deliberate limits

No client hydration, browser router, server rendering, data fetching, error/loading boundaries, React Server Components, aliases, catch-all routes, base-path support, transactional output, or production-grade diagnostics. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
