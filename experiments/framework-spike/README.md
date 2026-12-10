# TSX application framework spike

This is a disposable architecture experiment, not product code or a public API. It tests React/TSX with Vite's CSS build pipeline, file-based route discovery, nested layouts, static parameter generation, and static HTML rendering. It also has a Preact-compat build so a lighter runtime can be compared against the same source fixture.

## Run

```sh
npm ci
npm run check
npm test
npm run test:preact
npm run build
npm run preview  # then open the live preview
npx playwright install chromium  # one-time local prerequisite
npm run test:browser
```

The app tree contains a root route, nested docs layouts, `/docs/[slug]/`, `/reference/[...parts]/`, and a root `not-found.tsx`. Both builds emit six route directory-index HTML pages, a separate `404.html` artifact, one hashed CSS asset, and a hashed SVG referenced from that CSS. Complete `<html>` documents are rendered for pages and the not-found artifact; stylesheet links are placed in `<head>` in the initial response, not injected by browser JavaScript. The output includes no client JavaScript.

## Questions this spike tests

- Can Vite load TSX modules for a small static renderer without us writing a compiler or bundler?
- Can imported CSS and CSS-referenced images be emitted with hashed URLs and linked before first paint?
- Are nested layouts and finite dynamic route generation understandable with a compact contract?
- Can a pure route graph separate filesystem discovery from matching, with deterministic precedence and safe path handling?
- Does a lighter Preact-compatible renderer materially improve build speed or output for this static use case?
- Can the static output preserve normal browser URLs and direct deep links?

## Initial evidence

On the Arena sandbox (Node 22.22.3), five alternating local builds of the original four-route fixture per renderer took 0.393–0.562 seconds for React and 0.383–0.537 seconds for Preact. The medians were 0.410 seconds and 0.431 seconds respectively; that fixture showed no meaningful build-time win for Preact. The current fixture has six generated routes (including two non-empty catch-all outputs) plus `404.html`; each renderer emits one hashed CSS asset and a hashed SVG referenced by that CSS, and static-only output contains no browser JavaScript. Render output is assembled in a sibling staging directory and promoted only after route rendering succeeds; a directory lock rejects concurrent builds. A hard process termination can leave a stale lock or backup requiring manual recovery, so this remains spike infrastructure, not production-grade build locking. React remains the leading candidate because its ecosystem matches the Next-inspired direction, while Preact is a viable smaller-runtime candidate if client hydration becomes important. This is not a hydration or large-site comparison.

The six generated route documents total 4,050 bytes; `404.html` is 564 bytes, the stylesheet is 1,318 bytes, and the SVG asset is 173 bytes. These tiny synthetic numbers are not scale claims or comparisons against Astro, Next, or Vite; they only show the pipeline is not obviously slow at this fixture size. `npm audit` reported zero vulnerabilities at the time of the spike.

For a hands-on look, run `npm run build` followed by `npm run preview` from this directory; the preview server serves the generated static files, route directory indexes, and the `404.html` artifact. This is a local test/preview utility, not a production server or provider-compatibility claim. The browser test at `e2e/no-fouc.test.mjs` disables JavaScript and checks authored styles on direct routes, including a generated catch-all path, then delays CSS and asserts that first contentful paint does not precede stylesheet completion. The local test/preview server maps an unknown path to `404.html` with status 404; that verifies the artifact contract in this fixture, not any production host. It passed in the dedicated GitHub Actions workflow on Node 22.18 and 24 using Playwright 1.65.2 / Chromium 159.0.8154.6. I attempted a local bundled Chromium run, but this sandbox lacks `libnspr4.so`; the browser evidence comes from CI. This verifies the original static fixture's initial-document CSS behavior, not future client-side navigation or hydration. The Node static preview utility verifies directory-index routing, maps misses to `404.html` with status 404, supports `GET`/`HEAD`, rejects malformed/traversal paths and symlink escapes, and is intended only for hands-on review and tests—not as a production server or provider-compatibility claim. The browser suite now includes the generated catch-all and not-found case; it has not been rerun locally because this sandbox lacks `libnspr4.so`.

## Adapter feasibility evaluation (no adapter implemented)

The possible adapter stories are distinct: a static-host configuration helper versus a server-runtime translation to a platform function API. The static build already emits plain files and deployment guidance; the test-only Node file server does not model a production host. No provider or deployment requirement is selected, and the separate Astro documentation site's Vercel deployment is not evidence for vjsRouter compatibility. See [`ADAPTERS-EVALUATION.md`](./ADAPTERS-EVALUATION.md) for the threat model, static/server deployment split, observability, and provider-specific upgrade gate.

**Decision:** do not add adapters now. Revisit only when a provider, mode, concrete obstacle, and real-target acceptance test are named; implement one adapter at a time without changing neutral static output.

## Static metadata and not-found contract

Metadata is resolved from root layout to nested layouts to page. Fields merge independently (`title` and `description` only); the nearest descendant wins, and a module's `generateMetadata({ params })` values override that module's static `metadata` values. Missing values inherit, then fall back to root defaults. Unknown fields and empty/non-string values fail the build with the declaring source. Title templates, social metadata, canonicals, and URL generation are deliberately out of scope.

`src/app/not-found.tsx` is required and must be at the app root. It renders inside the root document layout and emits `404.html`; it is not inserted into the route matcher. The artifact itself cannot force an HTTP status. A host must be configured to serve `404.html` with status 404, and this spike makes no host-compatibility or status-code claim.

## Deliberate limits

No client hydration, browser router, server rendering, data fetching, error/loading boundaries, React Server Components, aliases, request-time catch-all handling, base-path support, incremental builds, deployment adapters, provider compatibility claims, or production-grade diagnostics. Output is root-mounted directory-index HTML; the spike has no app-config schema or base-path option. Catch-all patterns are expanded only from finite `generateStaticParams()` results during the static build. Filesystem discovery rejects symlinked app paths and validates route ambiguity before loading page modules or invoking generators. Preact is exercised through its React-compat alias, not as a separate public type/API contract. The route scanner and builder are intentionally small and unsuitable for publishing. A passing spike is evidence for a direction, not permission to copy this implementation into `src/`.
