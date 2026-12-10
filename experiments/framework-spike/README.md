# TSX application framework spike

This is a disposable architecture experiment, not product code or a public API. It tests React/TSX with Vite's CSS build pipeline, file-based route discovery, nested layouts, static parameter generation, and static HTML rendering. It also has a Preact-compat build so a lighter runtime can be compared against the same source fixture.

## Run

```sh
npm ci
npm run check
npm test
npm run test:preact
npm run build:tailwind
npm run build:bootstrap
npm run build:bootstrap:cdn
node scripts/build.mjs --base-path /preview
npx playwright install chromium  # one-time local prerequisite
npm run test:browser
```

The app tree contains a root route, nested docs and dynamic-segment layouts, `/docs/[slug]/`, and a non-empty `/docs/[...parts]/` catch-all generated from `generateStaticParams()`. Both builds emit seven directory-index route documents, an optional app-level `not-found.tsx` as `404.html`, one hashed global stylesheet plus one hashed CSS bundle per discovered CSS module, a hashed SVG referenced from CSS, and a hashed WOFF2 font. `public/favicon.svg` is copied unchanged and linked from each document; the font's OFL license is copied into `licenses/`. Complete `<html>` documents and all required CSS links are emitted before browser JavaScript. The home route opts into one bounded counter island and gets one external hashed hydration entry; routes without islands and the 404 output get no script tags. The counter's initial value/content exists in the HTML and remains visible when JavaScript is disabled.

## Explicit server-rendered routes

Static generation remains the default. A route opts into request-time rendering by exporting `renderMode = 'ssr'` from its `page.tsx`:

```tsx
export const renderMode = 'ssr';

export default function Guide({ params }: { params: { slug: string } }) {
  return <article>{params.slug}</article>;
}
```

For a hybrid page, declare the paths to pre-render as well:

```tsx
export const renderMode = 'hybrid';
export function generateStaticParams() {
  return [{ slug: 'popular' }];
}

export function isNotFound({ params }: { params: { slug: string } }) {
  return params.slug === 'unavailable';
}
```

`ssr` and `hybrid` are currently limited to dynamic routes. An SSR-only route must not export `generateStaticParams()`; a `hybrid` route must export it, and those returned paths are built as static HTML while other safe paths matching that route pattern fall back to request-time rendering. The normal build still writes all static routes; if any SSR or hybrid route exists it additionally emits a self-contained `dist/server/entry.mjs` bundle and `dist/server/start.mjs`. Since `dist/server/` is compiler-owned in this mode, an authored public `server/` directory or pre-rendered route output under `/server/` is rejected rather than overwritten. Start it with `npm start` from this experiment package, or run the generated start script directly. `HOST`, `PORT` configure the listener (defaults `0.0.0.0` and `3000`). A server-mode build currently requires the root base path. CSS/framework compilation still uses the same Vite graph and stylesheet links as static rendering.

The production server serves built HTML before considering request-time work, then dispatches only route records marked `ssr` or `hybrid`. A server-rendered page may export `isNotFound({ params })`, returning a boolean or promise of a boolean: `true` serves the built app-level `404.html` with HTTP 404 (or a plain 404 if no document exists), while `false` continues to render the page. The guard runs only for a request-time miss, after generated HTML lookup; static snapshots are not revalidated. A non-boolean result fails closed as a generic 500. This is a single app-level fallback contract, not a nested not-found boundary or a general status/redirect API. The server also serves files enumerated from the built asset tree, applies the route graph's single-decode/canonical redirect rules, and rejects unsafe/malformed paths before invoking page code. The isolated limits are GET/HEAD only, no request bodies, 8 KiB request targets, 16 KiB headers, at most 32 concurrent SSR renders, 4 MiB rendered HTML, and a 10-second SSR deadline. Renderer errors become generic 500 responses; timeout responses are 504. Shutdown handles SIGINT/SIGTERM by draining connections, with a 10-second forced-close deadline. These are fixture defaults, not production security certification.

SSR in this milestone is React server rendering only: route modules, layouts and metadata are compiled into the server bundle, but server-rendered page paths cannot render client islands; there is no streaming, request data API, cache/revalidation contract, adapter, or deployment-host compatibility claim. Static-only builds do not contain a server directory or require Node at runtime. The SSR test fixture is built separately by `npm test` and tests the generated bundle and actual start script through HTTP; it does not turn the public HTML CLI into an app command.

## Route contract under test

- Static directories, `[slug]` parameters, and terminal `[...parts]` catch-alls map to canonical trailing-slash URLs and directory-index output.
- Specificity is deterministic: static segments beat parameters, parameters beat catch-alls. Same-shape patterns with different parameter names are ambiguous and rejected.
- Dynamic static routes need a finite `generateStaticParams()` list. Hybrid routes require the same finite list, then SSR-fallback safe misses for that pattern; SSR-only routes omit the list. Catch-all values are non-empty arrays; generated path segments must be lower-case portable slugs. Traversal, separators, Windows device names, duplicate output paths, and unsafe request encodings fail.
- Request-path normalization decodes each segment once, rejects encoded separators/dot traversal/malformed escapes, and preserves query/fragment data separately from route matching.
- Optional catch-alls and aliases are not implemented. Request-time resolution is limited to explicit `ssr`/`hybrid` dynamic patterns in the Node experiment. Base paths are a separate static build/test adapter contract described below; server mode currently requires `/` and this is not evidence about production hosts.
- An optional root `not-found.tsx` is rendered with the root document layout to `404.html`. The browser-test static host serves that artifact for missing files with HTTP 404 and verifies that a dynamic pattern without a generated file also returns 404. This defines only the test adapter contract: a static file alone does not guarantee an HTTP 404, and no production host adapter or dev server is implemented. Nested not-found boundaries remain outside this spike.

## Metadata merge contract under test

Each route resolves metadata from the root layout, nested layouts from outer to inner, then the page. For `title`, `description`, `canonical`, and `lang`, the last value in that order wins. `lang` defaults to `en`. A layout may provide `titleTemplate` with exactly one `%s`; the nearest ancestor template above the layer that supplied the selected title is applied once. A template does not wrap its own layout's fallback title, and templates do not compose.

`openGraph` merges one field at a time in the same order. Its supported fields are `title`, `description`, `type`, `url`, and `siteName`; unspecified OG title, description, and URL inherit the final document title, description, and canonical URL. The renderer emits each resolved field once. `metadata` and `generateMetadata()` are mutually exclusive; layouts use static metadata, while a page-level generator receives the concrete static route params. Metadata is validated with the exporting source path: unknown fields, malformed language tags, unsafe/non-HTTP canonical URLs, invalid values, and unsupported combinations fail. Page-level `generateMetadata()` receives the concrete params both during static generation and request-time SSR. Richer social cards, relative canonicals, title-template composition, and client-side metadata updates are intentionally outside the prototype.

## CSS and asset graph under test

The built global CSS entry imports shared tokens from `src/styles/tokens.css`, references `src/assets/route-mark.svg` through a CSS `url()`, and defines a local variable font face. TSX pages can import `.module.css` files; the build discovers them from the Vite SSR module graph, passes them through Vite's CSS Modules transform, and links the global sheet plus only route/layout CSS modules required by that document in the initial head. Two fixture modules both define `.title`; Vite emits distinct local class names and the renderer's HTML uses the exact classes present in the hashed module CSS. CSS-only JavaScript shims are removed from the static asset graph; the standalone browser build includes each component's class mapping with its lazy JavaScript chunk. The browser suite checks that route/layout/island styles apply with JavaScript disabled and that unrelated routes do not link those module bundles. Each document receives the global stylesheet and only the module CSS imported by its page/layout dependency graph. Vite resolves image and font dependencies with content hashes; `assetsInlineLimit: 0` keeps the SVG external so delivery is observable, while `sourcemap: false` excludes client source maps from static output. The IBM Plex Sans Variable Latin upright WOFF2 is vendored from `@fontsource-variable/ibm-plex-sans@5.3.1` under SIL Open Font License 1.1. Its provenance, SHA-256, copyright, and subset boundary are recorded beside the binary; the full license is copied to `public/licenses/` and appears in static output. The face uses `font-display: swap`; the browser E2E observes the actual font response, checks its WOFF2 content type, and verifies the face is available with JavaScript disabled. Non-Latin text intentionally falls back to system fonts. A separate `public/favicon.svg` is copied byte-for-byte to the output root and linked by the root document; browser checks verify the hashed SVG and public icon delivery as SVG. The test-only static adapter applies immutable one-year caching only to hashed files under `assets/`, revalidates HTML and stable public paths, and returns a real HTML 404 for missing assets; this is fixture policy, not production-host guidance. CSS Modules and route-level stylesheet selection have only this prototype-level validation; the later base-path section documents the separate fixture contract and its limits.

## Client enhancement and hydration contract

The framework experiment uses **bounded, opt-in client islands**, not whole-route hydration. A page/layout is still rendered as complete static HTML. `defineIsland(name, Component)` wraps one component in a stable `data-vjs-island` container and serializes its props into an escaped data attribute. `src/client/islands.ts` is an explicit lazy browser registry; names must agree with the server wrapper. The builder emits the CSS/public graph, renders the documents once while collecting island types, and compiles the separate browser graph only when at least one rendered island exists. It rejects Node builtins and app/build/test modules in the emitted browser graph, then inserts an external hashed script only in documents that actually rendered a registered island. No inline bootstrap, client router, or navigation interception is introduced; normal links remain full-document navigation.

Island props are deliberately JSON-only: null, booleans, strings, finite numbers, arrays, and plain objects. Undefined values, functions, symbols, non-finite values, dates/class instances, and circular references are build errors; callbacks and server objects cannot cross the boundary. Server markup and its initial CSS remain usable without JavaScript. Two counter instances and a distinct status button demonstrate this: initial labels/values are in the HTML; interaction starts only after the matching component chunk loads and `hydrateRoot` runs. Controls are inert when JavaScript is disabled, and nearby copy states that limitation. Each island is hydrated independently; repeated instances share one cached import promise, different island types use separate lazy chunks, and an unknown name, malformed props, or a failed type chunk is reported and isolated. React's `onRecoverableError` marks and reports a deliberate server/client markup mismatch while React replaces only that island with its client-rendered tree. Browser tests exercise multi-instance/type loading, failed-chunk isolation, invalid-name/props containment, and React mismatch recovery. This fixture does not imply arbitrary client components, event replay, hydration scheduling, or progressive server actions.

Island CSS remains part of the route's ordinary render-blocking stylesheet graph and is linked in `<head>` before any module executes. The separate client build's CSS output is not duplicated; its lazy-import preload references resolve to the same hashed local CSS assets. Client entry/chunk URLs are same-origin and content-hashed, so a restrictive deployment can begin with `script-src 'self'` for this fixture (plus deployment-specific nonce/hash needs); this is guidance for emitted assets, not a complete CSP policy. The optional Bootstrap CDN profile still needs its own `style-src` allowance and is not a JS source. Browser tests check visible SSR state with JavaScript disabled, independent interactions after hydration, chunk request/reuse behavior, route-specific script emission, failed chunk containment, local MIME/delivery, and hydration recovery. The static test adapter's 404/cache/path behavior remains fixture-only.

A true no-island build is exercised via `node scripts/build.mjs --fixture no-islands` (also part of `npm test`). It produces static HTML, CSS, public assets, and `404.html`, with zero `.js` chunks and no module script in any document; the normal fixture still emits browser chunks because its Home route renders islands. On Node 22, that complete React Home client graph totals 429,916 raw / 130,570 gzip / 107,417 Brotli bytes across the eager entry plus lazy counter, status, and shared JSX-runtime chunks. Per file: entry 422,956 / 127,382 gzip; counter 807 / 447; shared JSX runtime 5,389 / 2,293; status 764 / 448. Preact-compat totals 21,033 / 9,218 / 8,330 across those chunks (entry 19,198 / 8,090 gzip). These are synthetic local compressed-file sums, not negotiated transfer measurements or general framework rankings. The eagerly imported React DOM hydration runtime dominates; code splitting keeps type-specific code separate but is not a cure for the framework baseline. It avoids loading an unused component chunk and one module is shared across same-type islands; it does not claim a duplicate React runtime per island. The compatibility build aliases `react-dom/client` to `preact/compat/client`; browser behavior is configured for CI coverage and should not be generalized beyond that evidence.

## CSS-framework integration experiment

The default `npm run build` remains framework-free and writes `dist/`. Optional, isolated profiles are available with `npm run build:tailwind`, `npm run build:bootstrap`, and `npm run build:bootstrap:cdn`; they write `dist-tailwind/`, `dist-bootstrap/`, and `dist-bootstrap-cdn/` so experimenting cannot replace the normal output. All continue through the same route renderer, output transaction, manifest collision checks, and route-aware module CSS linking.

Tailwind CSS v4 is enabled only in the Tailwind Vite mode with `@tailwindcss/vite`. Its CSS entry imports `tailwindcss`, explicitly scans `src/app` for TSX classes, then imports the app stylesheet. This is build-time generation: generated utility CSS is a local hashed asset; no Tailwind browser runtime or script is emitted. Bootstrap CSS is imported from the pinned npm package into a `vendor` cascade layer and compiled into a local hashed asset; the explicit layer order keeps authored reset/base/component rules above vendor defaults. Bootstrap JavaScript is deliberately not loaded: the new hydration contract is for explicitly registered local islands, not Bootstrap's global plugin runtime or component lifecycle. Shared fixture classes exercise utilities emitted by both systems. In this fixture the Tailwind global bundle is about 8 KB, while the full Bootstrap stylesheet is about 232 KB; that is a fixture-specific observation, not a performance conclusion. `npm test` checks emitted utilities and asset isolation, and the dedicated Chromium workflow checks computed styles with JavaScript disabled for both profiles.

CDN delivery is a separate deployment mode, not a Vite CSS import or part of the local asset graph. The opt-in Bootstrap CDN profile emits a pinned HTTPS stylesheet link with SHA-384 SRI derived from the exactly pinned npm package, anonymous CORS, and `no-referrer`; the CDN link precedes local styles, but normal unlayered rules from an external stylesheet can outrank layered app rules regardless of link order. Therefore this profile validates secure-link mechanics only—not visual parity with the local Bootstrap build. Use the local profile when cascade-layer overrides matter. Tests verify the URL, digest, attributes, ordering, and deterministic HTML, but deliberately do not fetch the CDN. Before deploying it, verify the remote bytes still match the package digest and configure the chosen host's CSP/cache policy. Runtime CDN failure, provider behavior, privacy review, and production delivery remain unvalidated. Tailwind's browser/Play CDN is not used as a substitute for compiling utility CSS: it adds a third-party browser runtime outside this experiment's locked Vite asset graph. Use the local Vite profile for Tailwind. The Bootstrap CDN option is an integration fixture, not a claim of provider compatibility.

## Base-path contract under test

The default root build is unchanged. `node scripts/build.mjs --base-path /preview` normalizes the prefix to `/preview/`, configures Vite's public base, and emits the site tree under `dist-basepath/preview/` so files on disk mirror the prefixed URLs. HTML links, the favicon, canonical/Open Graph URLs, CSS-module links, hashed CSS `url()` references, and font/image URLs are checked for exactly one prefix. App-authored internal links and URL metadata use `src/lib/app-path.ts` (`appPath()` / `appUrl()`); arbitrary hard-coded root-relative strings are intentionally not rewritten by parsing final HTML. Prefix segments must be static, lower-case, portable route slugs; percent-encoded paths, traversal, query/fragment strings, and unsafe separators are rejected. The browser-test adapter maps only the configured URL prefix into that nested output directory and verifies direct routes/assets both with JavaScript disabled and for the opt-in island bundle. This defines fixture behavior only; deployment rewrites, provider path stripping, root/base URL behavior, and CDN/host compatibility are not inferred.

## Generated-output ownership and collisions

Vite copies public files into the stage before it writes compiled outputs, so a path collision there can otherwise replace one side. After Vite builds, the fixture compares recursively enumerated public files with generated paths recorded in the Vite manifest and aborts the staged build on any intersection before route rendering or promotion. The renderer also creates each HTML path exclusively rather than truncating an existing file. If a public file already occupies a generated route path (including `404.html`), or blocks a required route directory, the build fails with the owning route source and output path; it does not silently replace either file. Collision tests cover a content-hashed Vite asset/public collision, the generated Vite manifest, exact route-path conflicts, file-as-directory conflicts, not-found output, and preservation of the previous published tree through the staged-build transaction. These checks define only this compiler fixture's output ownership, not any host's routing behavior.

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

On the Arena sandbox (Node 22.22.3), five alternating local builds per renderer of the seven-route fixture before adding the 404 artifact took 0.392–0.556 seconds for React and 0.398–0.527 seconds for Preact. The medians were 0.420 seconds and 0.400 seconds respectively; the spread and tiny workload do not support a meaningful speed winner. That earlier fixture produced 5,283 total HTML bytes and a 1,159-byte CSS asset; generated HTML differed only in a charset attribute's casing. The current eight-document output (seven generated routes plus `404.html`) emits 10,613 HTML bytes and 2,949 CSS bytes across six hashed stylesheets for React (10,517 HTML bytes for Preact-compat). It also emits one 45,712-byte hashed Latin WOFF2, one 286-byte hashed SVG, the 268-byte public favicon, the 4,429-byte OFL license, and four JavaScript chunks referenced or dynamically loaded only on Home. The no-island fixture emits no JavaScript at all. Two consecutive React builds are checked for deterministic file hashes by the test suite. These are synthetic measurements, not scale claims. Preact-compat is materially smaller in this fixture's browser graph, but this is not a general framework ranking.

These synthetic measurements are not scale claims or comparisons against Astro, Next, or Vite. They only show the pipeline is not obviously slow at this fixture size. `npm audit` reported zero vulnerabilities at the time of the spike.

The browser test at `e2e/no-fouc.test.mjs` disables JavaScript to check authored styles and SSR island content on direct routes, then enables JavaScript to verify the entry, lazy type chunks, same-type import reuse, failed-chunk containment, and independent interaction. It also delays CSS and asserts first contentful paint does not precede stylesheet completion. The expanded React and Preact-compat tests passed dedicated GitHub Actions on Node 22.18 and 24 using Playwright 1.65.2 / Chromium 159.0.8154.6 (Framework run `48523656019`, head `f790a0d`). The regular repository CI also passed Chromium, Firefox, WebKit, documentation, and OS/Node matrices (run `48523656084`). Local browser execution remains blocked because this sandbox lacks the Playwright Chromium executable. The test server and its 404/cache/base-path behavior remain fixture-only.

## Node SSR runtime boundary

The runtime module's lower-level contract tests remain in `test/server-runtime.test.mjs`; compiler-to-server artifact integration and real start-command behavior are covered separately by `test/server-build.test.mjs` and `test/server-start.test.mjs`. Those tests invoke the emitted server modules and verify generated HTML, CSS assets, request-time metadata/rendering, HTML escaping, canonical redirects, generated 404 responses, missing-artifact failure, and graceful SIGTERM shutdown. Static output is separately asserted to have no server directory. This integration stays test-fixture-only and makes no production-host compatibility claim.

## Streaming feasibility evaluation (not a runtime feature)

Candidate story for assessment: an SSR report route has a useful page shell and summary while an optional, slow detail section loads. `test/streaming-evaluation.test.mjs` confirms React's `renderToPipeableStream` can send the shell and Suspense fallback before that section resolves, then append the completed content.

The probe also exercises failure timing. A shell error arrives before any bytes are committed and can still map to a conventional HTTP error. A suspended-segment error or abort after shell output instead leaves the fallback in the body and appends React client-recovery markup; the response status is already committed and cannot be replaced with a clean HTTP 500. Completion therefore depends on the browser running React's inline reveal/recovery script. Without JavaScript, the fallback remains; strict CSP can block that script unless a nonce is applied and propagated (or policy is relaxed). This prototype has neither a CSP/nonce contract nor a user requirement allowing JavaScript-dependent SSR content, so the early-shell gain is not yet acceptable as an app-runtime behavior.

A production-grade stream path would need byte counting while chunks flow, bounded backpressure, abort on client disconnect, deadlines for render and transfer, and an explicit policy for post-shell failures. Observability should distinguish time-to-shell, completion, bytes sent, client aborts, and errors after headers. Static-only output must remain unchanged; static generation must wait for required Suspense content rather than publish fallback-only documents. Node streaming is not evidence for any host adapter. React's reveal/recovery markup is implementation behavior, so adoption also needs an explicit supported React version range and upgrade tests proving behavior under each dependency update.

**Decision:** evaluate, but do not integrate streaming into `startNodeRuntime` yet. Revisit only with a validated route story, CSP/nonce and no-JavaScript expectations, resource/transfer limits, failure observability, a deployment target, and a React upgrade policy.

## Forms/actions feasibility evaluation (not a runtime feature)

The bounded candidate is a no-JavaScript contact form with server-side validation and a confirmation response. This is a hypothesis for evaluation, not a confirmed user requirement. A static-first project can already author a native HTML form targeting a separately operated endpoint; a framework-owned action would require a real first-party backend use case. The current Node runtime intentionally permits only GET/HEAD and rejects request bodies, while static-only output remains Node-free. See [`FORM-ACTIONS-EVALUATION.md`](./FORM-ACTIONS-EVALUATION.md) for the threat model, static/deployment boundary, observability and upgrade requirements.

**Decision:** do not add server actions or mutation handling now. Revisit only with a confirmed first-party endpoint and backend ownership; evaluate a narrow native-form endpoint before any generalized action/RPC protocol.

## Caching/revalidation feasibility evaluation (not a runtime feature)

The candidate is repeated traffic to a public SSR event page whose data changes periodically. This is hypothetical; there is no request/data API or freshness requirement today. The runtime currently sends `Cache-Control: no-store` for both generated HTML and SSR HTML; generated hybrid paths remain authoritative and bypass request-time `isNotFound`. See [`CACHE-REVALIDATION-EVALUATION.md`](./CACHE-REVALIDATION-EVALUATION.md) for the distinction between HTTP caching and internal render/data caching, the privacy/key/staleness/resource threat model, and deployment/observability/upgrade requirements.

**Decision:** do not add caching or revalidation now. Keep `no-store` and static-file authority; revisit only with a concrete public-data freshness target and deployment topology.

## Image-processing feasibility evaluation (not a build feature)

The bounded candidate is a static article hero that needs responsive widths and modern-format variants, with native browser selection and a source fallback. A temporary Sharp 0.35.6 probe over one existing 1600×900 PNG showed promising selected-file sizes but substantial AVIF quality/effort build-time trade-offs; it did not establish perceived quality, representative-site gains, or cross-platform behavior. No dependency or output change was made. See [`IMAGE-PROCESSING-EVALUATION.md`](./IMAGE-PROCESSING-EVALUATION.md) for the measurements, parser threat model, static deployment design, diagnostics, and upgrade gate.

**Decision:** do not add image processing yet. Revisit only with a confirmed image-heavy story and representative assets; keep any first implementation build-time-only and host-neutral.

## Route-handler feasibility evaluation (not a runtime feature)

The candidate is a GET-only JSON catalog endpoint for a separate client. It is hypothetical; build-time JSON files may serve the same need with no server. The app scanner currently has no route-handler convention, and the Node runtime returns HTML for page renders while rejecting unsupported methods and bodies. See [`ROUTE-HANDLERS-EVALUATION.md`](./ROUTE-HANDLERS-EVALUATION.md) for the API contract, security boundaries, static/deployment story, and operational gates.

**Decision:** do not add route handlers now. Revisit only with a confirmed request-time data source and owner; start with one bounded GET-only JSON route in explicitly enabled Node mode.

## Deliberate limits

No browser router/client navigation, request data API, loading boundaries, React Server Components, aliases, production host adapters, nested not-found boundaries, custom response status/headers, streaming, caching/revalidation, or production-grade diagnostics. SSR-only routes cannot export `generateStaticParams()`; hybrid routes use finite static params plus an SSR fallback. Server mode requires the root base path, and server-rendered routes cannot render client islands. Request-time rendering is compiled into an isolated experimental server artifact, not a supported framework feature. Hydration remains a narrow two-type fixture (counter and status), not a general client-component API. Preact is exercised through its React-compat alias, not as a separate public type/API contract. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
