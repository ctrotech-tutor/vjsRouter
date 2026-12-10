# TSX application framework spike

This is a disposable architecture experiment, not product code or a public API. It tests React/TSX with Vite's CSS build pipeline, file-based route discovery, nested layouts, static parameter generation, and static HTML rendering. It also has a Preact-compat build so a lighter runtime can be compared against the same source fixture.

## Run

```sh
npm ci
npm run check
npm test
npm run test:preact
npx playwright install chromium  # one-time local prerequisite
npm run test:browser
```

The app tree contains a root route, nested docs and dynamic-segment layouts, `/docs/[slug]/`, and a non-empty `/docs/[...parts]/` catch-all generated from `generateStaticParams()`. Both builds emit seven directory-index route documents, an optional app-level `not-found.tsx` as `404.html`, a hashed stylesheet, and a hashed SVG referenced from CSS. `public/favicon.svg` is copied unchanged and linked from each document. Complete `<html>` documents are rendered for all generated documents; stylesheet links are placed in `<head>` in the initial response, not injected by browser JavaScript. The output includes no client JavaScript.

## Route contract under test

- Static directories, `[slug]` parameters, and terminal `[...parts]` catch-alls map to canonical trailing-slash URLs and directory-index output.
- Specificity is deterministic: static segments beat parameters, parameters beat catch-alls. Same-shape patterns with different parameter names are ambiguous and rejected.
- Every dynamic route needs a finite `generateStaticParams()` list for static output. Catch-all values are non-empty arrays; generated path segments must be lower-case portable slugs. Traversal, separators, Windows device names, duplicate output paths, and unsafe request encodings fail.
- Request-path normalization decodes each segment once, rejects encoded separators/dot traversal/malformed escapes, and preserves query/fragment data separately from route matching.
- Optional catch-alls, base paths, aliases, and server-time dynamic resolution are not implemented in this experiment.
- An optional root `not-found.tsx` is rendered with the root document layout to `404.html`. The browser-test static host serves that artifact for missing files with HTTP 404 and verifies that a dynamic pattern without a generated file also returns 404. This defines only the test adapter contract: a static file alone does not guarantee an HTTP 404, and no production host adapter or dev server is implemented. Nested not-found boundaries remain outside this spike.

## Metadata merge contract under test

Each route resolves metadata from the root layout, nested layouts from outer to inner, then the page. For `title`, `description`, `canonical`, and `lang`, the last value in that order wins. `lang` defaults to `en`. A layout may provide `titleTemplate` with exactly one `%s`; the nearest ancestor template above the layer that supplied the selected title is applied once. A template does not wrap its own layout's fallback title, and templates do not compose.

`openGraph` merges one field at a time in the same order. Its supported fields are `title`, `description`, `type`, `url`, and `siteName`; unspecified OG title, description, and URL inherit the final document title, description, and canonical URL. The renderer emits each resolved field once. `metadata` and `generateMetadata()` are mutually exclusive; layouts use static metadata, while a page-level generator receives the concrete static route params. Metadata is validated with the exporting source path: unknown fields, malformed language tags, unsafe/non-HTTP canonical URLs, invalid values, and unsupported combinations fail the build. Richer social cards, relative canonicals, title-template composition, and client-side metadata updates are intentionally outside the prototype.

## CSS and asset graph under test

The built CSS entry imports shared tokens from `src/styles/tokens.css` and references `src/assets/route-mark.svg` through a CSS `url()`. Vite resolves both into the CSS graph and emits the referenced SVG with a content hash; `assetsInlineLimit: 0` keeps the fixture's image external so the browser test proves that request path. A separate `public/favicon.svg` is copied byte-for-byte to the output root and linked by the root document. The browser E2E verifies the hashed image and public icon are served as SVG, and checks the style still applies with JavaScript disabled. CSS modules/scoping, fonts, multiple independent stylesheet bundles, and base-path URL rewriting are not part of this slice.

## Failure-safe output publication

Each build writes Vite assets and rendered route HTML into a unique sibling staging directory while the previous `dist/` remains untouched. A per-output exclusive lock prevents two builds from publishing to the same directory concurrently. Publication uses same-filesystem renames; if promotion fails after moving an existing output aside, the builder attempts to restore it. If both promotion and rollback fail, the error names the preserved backup and staging paths and leaves a recovery lock in place rather than deleting the only recoverable copies. Output paths that are files or symlinks are rejected. A successful promotion removes the previous output only after the new tree is live.

This is an application-level recovery contract, not a claim of power-loss durability or identical atomic-rename behavior on every filesystem. A killed process may leave a lock, staging directory, or backup; inspect the lock's recorded PID and the named recovery paths before manual cleanup. Do not delete a backup required by a reported rollback failure.

## Questions this spike tests

- Can Vite load TSX modules for a small static renderer without us writing a compiler or bundler?
- Can CSS imported by the build graph be emitted and linked before first paint?
- Are nested layouts and finite dynamic route generation understandable with a compact contract?
- Does a lighter Preact-compatible renderer materially improve build speed or output for this static use case?
- Can the static output preserve normal browser URLs and direct deep links?

## Initial evidence

On the Arena sandbox (Node 22.22.3), five alternating local builds per renderer of the seven-route fixture before adding the 404 artifact took 0.392–0.556 seconds for React and 0.398–0.527 seconds for Preact. The medians were 0.420 seconds and 0.400 seconds respectively; the spread and tiny workload do not support a meaningful speed winner. That earlier fixture produced 5,283 total HTML bytes and a 1,159-byte CSS asset; generated HTML differed only in a charset attribute's casing. The current build, including `404.html`, inherited metadata, and the public icon link, emits 8,772 total HTML bytes and the same 1,439-byte CSS asset for each renderer. Two consecutive current React builds produced identical file hashes. These are synthetic measurements, not scale claims. For static output, neither renderer ships browser JavaScript. React remains the leading candidate for ecosystem alignment with the Next-inspired direction; Preact remains a viable smaller-runtime candidate if hydration proves important. This is not a hydration or large-site comparison.

These synthetic measurements are not scale claims or comparisons against Astro, Next, or Vite. They only show the pipeline is not obviously slow at this fixture size. `npm audit` reported zero vulnerabilities at the time of the spike.

The browser test at `e2e/no-fouc.test.mjs` disables JavaScript and checks authored styles on direct routes, then delays CSS and asserts that first contentful paint does not precede stylesheet completion. It passed in the dedicated GitHub Actions workflow on Node 22.18 and 24 using Playwright 1.65.2 / Chromium 159.0.8154.6. I attempted a local bundled Chromium run, but this sandbox lacks `libnspr4.so`; the browser evidence comes from CI. This verifies the static fixture's initial-document CSS behavior, not future client-side navigation or hydration. Local static-server smoke tests returned 200 for the four generated routes and CSS asset.

## Deliberate limits

No client hydration, browser router, server rendering, data fetching, loading boundaries, React Server Components, aliases, base-path support, host adapters for 404 status, nested not-found boundaries, or production-grade diagnostics. The app-level `404.html` is only a static artifact; an actual HTTP 404 depends on host configuration. Preact is exercised through its React-compat alias, not as a separate public type/API contract. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
