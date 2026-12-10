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

The app tree contains a root route, nested docs and dynamic-segment layouts, `/docs/[slug]/`, and a non-empty `/docs/[...parts]/` catch-all generated from `generateStaticParams()`. Both builds emit seven directory-index route documents, an optional app-level `not-found.tsx` as `404.html`, one hashed global stylesheet plus one hashed CSS bundle per discovered CSS module, a hashed SVG referenced from CSS, and a hashed WOFF2 font. `public/favicon.svg` is copied unchanged and linked from each document; the font's OFL license is copied into `licenses/`. Complete `<html>` documents are rendered for all generated documents; stylesheet links are placed in `<head>` in the initial response, not injected by browser JavaScript. The output includes no client JavaScript.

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

The built global CSS entry imports shared tokens from `src/styles/tokens.css`, references `src/assets/route-mark.svg` through a CSS `url()`, and defines a local variable font face. TSX pages can import `.module.css` files; the build discovers them from the Vite SSR module graph, passes them through Vite's CSS Modules transform, and links the global sheet plus only route/layout CSS modules required by that document in the initial head. Two fixture modules both define `.title`; Vite emits distinct local class names and the renderer's HTML uses the exact classes present in the hashed module CSS. Vite also emits empty JavaScript shims for CSS-module entry points, which the fixture verifies are empty, removes, and drops from the manifest; no browser JavaScript is shipped. The browser suite checks that both modules' styles apply with JavaScript disabled and that unrelated routes do not link those module bundles. Each document receives the global stylesheet and only the module CSS imported by its page/layout dependency graph. Vite resolves image and font dependencies with content hashes; `assetsInlineLimit: 0` keeps the SVG external so delivery is observable, while `sourcemap: false` excludes client source maps from static output. The IBM Plex Sans Variable Latin upright WOFF2 is vendored from `@fontsource-variable/ibm-plex-sans@5.3.1` under SIL Open Font License 1.1. Its provenance, SHA-256, copyright, and subset boundary are recorded beside the binary; the full license is copied to `public/licenses/` and appears in static output. The face uses `font-display: swap`; the browser E2E observes the actual font response, checks its WOFF2 content type, and verifies the face is available with JavaScript disabled. Non-Latin text intentionally falls back to system fonts. A separate `public/favicon.svg` is copied byte-for-byte to the output root and linked by the root document; browser checks verify the hashed SVG and public icon delivery as SVG. The test-only static adapter applies immutable one-year caching only to hashed files under `assets/`, revalidates HTML and stable public paths, and returns a real HTML 404 for missing assets; this is fixture policy, not production-host guidance. CSS Modules and route-level stylesheet selection have only this prototype-level validation; base-path URL rewriting remains unimplemented.

## CSS-framework integration experiment

The default `npm run build` remains framework-free and writes `dist/`. Optional, isolated profiles are available with `npm run build:tailwind`, `npm run build:bootstrap`, and `npm run build:bootstrap:cdn`; they write `dist-tailwind/`, `dist-bootstrap/`, and `dist-bootstrap-cdn/` so experimenting cannot replace the normal output. All continue through the same route renderer, output transaction, manifest collision checks, and route-aware module CSS linking.

Tailwind CSS v4 is enabled only in the Tailwind Vite mode with `@tailwindcss/vite`. Its CSS entry imports `tailwindcss`, explicitly scans `src/app` for TSX classes, then imports the app stylesheet. This is build-time generation: generated utility CSS is a local hashed asset; no Tailwind browser runtime or script is emitted. Bootstrap CSS is imported from the pinned npm package into a `vendor` cascade layer and compiled into a local hashed asset; the explicit layer order keeps authored reset/base/component rules above vendor defaults. Bootstrap JavaScript is deliberately not loaded: its interactive components require a client-runtime/dependency contract that this no-JavaScript HTML slice does not have. Shared fixture classes exercise utilities emitted by both systems. In this fixture the Tailwind global bundle is about 8 KB, while the full Bootstrap stylesheet is about 232 KB; that is a fixture-specific observation, not a performance conclusion. `npm test` checks emitted utilities and asset isolation, and the dedicated Chromium workflow checks computed styles with JavaScript disabled for both profiles.

CDN delivery is a separate deployment mode, not a Vite CSS import or part of the local asset graph. The opt-in Bootstrap CDN profile emits a pinned HTTPS stylesheet link with SHA-384 SRI derived from the exactly pinned npm package, anonymous CORS, and `no-referrer`; the CDN link precedes local styles, but normal unlayered rules from an external stylesheet can outrank layered app rules regardless of link order. Therefore this profile validates secure-link mechanics only—not visual parity with the local Bootstrap build. Use the local profile when cascade-layer overrides matter. Tests verify the URL, digest, attributes, ordering, and deterministic HTML, but deliberately do not fetch the CDN. Before deploying it, verify the remote bytes still match the package digest and configure the chosen host's CSP/cache policy. Runtime CDN failure, provider behavior, privacy review, and production delivery remain unvalidated. Tailwind's browser/Play CDN is not used as a substitute for compiling utility CSS: it executes a browser runtime and violates this slice's no-client-JavaScript contract. Use the local Vite profile for Tailwind. The Bootstrap CDN option is an integration fixture, not a claim of provider compatibility.

## Base-path contract under test

The default root build is unchanged. `node scripts/build.mjs --base-path /preview` normalizes the prefix to `/preview/`, configures Vite's public base, and emits the site tree under `dist-basepath/preview/` so files on disk mirror the prefixed URLs. HTML links, the favicon, canonical/Open Graph URLs, CSS-module links, hashed CSS `url()` references, and font/image URLs are checked for exactly one prefix. App-authored internal links and URL metadata use `src/lib/app-path.ts` (`appPath()` / `appUrl()`); arbitrary hard-coded root-relative strings are intentionally not rewritten by parsing final HTML. Prefix segments must be static, lower-case, portable route slugs; percent-encoded paths, traversal, query/fragment strings, and unsafe separators are rejected. The browser-test adapter maps only the configured URL prefix into that nested output directory and verifies direct routes/assets without JavaScript. This defines fixture behavior only; deployment rewrites, provider path stripping, root/base URL behavior, and CDN/host compatibility are not inferred.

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

On the Arena sandbox (Node 22.22.3), five alternating local builds per renderer of the seven-route fixture before adding the 404 artifact took 0.392–0.556 seconds for React and 0.398–0.527 seconds for Preact. The medians were 0.420 seconds and 0.400 seconds respectively; the spread and tiny workload do not support a meaningful speed winner. That earlier fixture produced 5,283 total HTML bytes and a 1,159-byte CSS asset; generated HTML differed only in a charset attribute's casing. The current build, including `404.html`, inherited metadata, public icon, font-license copy, and three CSS modules, emits 9,151 total HTML bytes and 2,434 CSS bytes across four hashed stylesheets for each renderer. It also emits one 45,712-byte hashed Latin WOFF2, one 286-byte hashed SVG, the 268-byte public favicon, and a 4,429-byte OFL license. Two consecutive React builds produced identical file hashes for this expanded fixture. These are synthetic measurements, not scale claims. For static output, neither renderer ships browser JavaScript. React remains the leading candidate for ecosystem alignment with the Next-inspired direction; Preact remains a viable smaller-runtime candidate if hydration proves important. This is not a hydration or large-site comparison.

These synthetic measurements are not scale claims or comparisons against Astro, Next, or Vite. They only show the pipeline is not obviously slow at this fixture size. `npm audit` reported zero vulnerabilities at the time of the spike.

The browser test at `e2e/no-fouc.test.mjs` disables JavaScript and checks authored styles on direct routes, then delays CSS and asserts that first contentful paint does not precede stylesheet completion. It passed in the dedicated GitHub Actions workflow on Node 22.18 and 24 using Playwright 1.65.2 / Chromium 159.0.8154.6. I attempted a local bundled Chromium run, but this sandbox lacks `libnspr4.so`; the browser evidence comes from CI. This verifies the static fixture's initial-document CSS behavior, not future client-side navigation or hydration. Local static-server smoke tests returned 200 for the four generated routes and CSS assets.

## Deliberate limits

No client hydration, browser router, server rendering, data fetching, loading boundaries, React Server Components, aliases, base-path support, host adapters for 404 status, nested not-found boundaries, or production-grade diagnostics. The app-level `404.html` is only a static artifact; an actual HTTP 404 depends on host configuration. Preact is exercised through its React-compat alias, not as a separate public type/API contract. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
