# Proposal: optional browser runtime for zero-build HTML sites

**Status:** experimental prototype implemented on main. It is not production-supported or published to a CDN; do not use the illustrative URL below as a real URL. The npm registry's current latest version, `0.2.0`, predates this entry and its published tarball does not contain `lib/browser/runtime.js`; a future release is required before the browser URL can work.

## Summary

Explore a second, opt-in way to use vjsRouter for people who write ordinary HTML but cannot or do not want to install Node.js, npm, or run a CLI. The existing CLI remains the recommended build-time workflow and is not replaced or weakened.

The most credible first browser feature is optional shared-layout composition. A prototype browser module now fetches a same-origin layout and inserts the current page's head and body content into its slots. Route paths and links remain ordinary static-site behavior. The browser module does not discover files, validate a project, run a development server, or create static output. It is not yet published or supported.

## Product distinction

### Existing build mode

- Node.js and the vjsRouter CLI are used by the site author.
- `check`, `dev`, and `build` operate on a project directory.
- Layout composition and route validation happen before deployment.
- The deployed site is ordinary static output and does not require a vjsRouter runtime.

### Proposed browser mode

- No vjsRouter npm installation, project initialization, CLI, or vjsRouter build step is required.
- The author writes and hosts ordinary complete HTML documents and includes the browser module on pages that need shared layout composition.
- The browser fetches and applies the layout at page load.
- The site's host still serves each page at its URL. Folder paths do not create routes by themselves; the files and static host's directory-index behavior must agree.
- This mode requires a web origin. Opening pages with `file://` is not a supported workflow because browser fetch security prevents reliable layout loading.

These are independent workflows for different constraints. Browser mode is additive; it must not remove, replace, or weaken the existing CLI path. They must remain independently usable and separately documented.

## Goals

1. Let an HTML-first author reuse one site-wide shell without installing a package or running the vjsRouter CLI.
2. Preserve complete HTML pages and normal browser navigation.
3. Fail open: if the script, layout fetch, or composition fails, the page's original content remains usable.
4. Keep the browser entry small, dependency-free at runtime, versioned, and suitable for a CDN.
5. Reuse the existing layout marker vocabulary where semantics can be kept compatible.
6. Keep the current CLI's route, validation, build, and deployment behavior unchanged.

## Current prototype boundary

The prototype on main is intentionally smaller than a supported release:

- Entry point: `src/browser/runtime.ts`, compiled to `lib/browser/runtime.js` by the existing TypeScript build. It has no Node imports or production dependencies; the artifact is included by the existing `lib/` package allowlist.
- Initialization: an ESM script tag directly inside `<head>` or `<body>` has one `data-vjsrouter-layout` URL. The URL must be same-origin with the page and cannot contain credentials. A static host must serve the complete page and the configured layout.
- Composition: the runtime uses browser DOM APIs, the existing `vjs:head` and `vjs:content` markers, and page-title / language / charset / viewport precedence. It moves live page nodes, so it does not serialize the whole document or intentionally execute page scripts a second time.
- Safety limits: executable scripts in the fetched layout are rejected. Relative asset URLs in a shared layout can resolve against the current route; root-relative asset URLs are the safe initial convention. The prototype does not implement the CLI's `basePath` rewriting.
- Failure behavior: absent configuration is a no-op. A missing, invalid, cross-origin, or unreachable layout produces a warning and leaves the original page content in place.
- Verification: unit tests use `happy-dom`, and `e2e/browser-runtime.test.mjs` provides Playwright checks for Chromium, Firefox, and WebKit. The dedicated GitHub Actions browser matrix passed for all three engines on the merged prototype. The local environment still lacks installed Playwright browsers. The compiled entry measured 11,254 bytes raw, 3,094 bytes gzip, and 2,653 bytes Brotli in the current toolchain; package tests enforce provisional ceilings of 6 KiB gzip and 5 KiB Brotli, not a public performance promise. A verified CDN/package URL is also required before release.

This is a technical spike, not a promise that every existing CLI layout will work unchanged in browser mode. In particular, layout scripts and base-path deployments remain unsupported in the prototype.

## Non-goals for the first version

- Client-side route interception, History API navigation, or a single-page application router.
- Discovering a site's files, generating URLs, or fixing host-level 404 responses.
- Project validation, a development server, live reload, asset rewriting, or static output generation.
- Making `file://` use work.
- Replacing the CLI workflow or claiming feature parity with it.
- Server-side rendering, edge rendering, API routes, dynamic parameters, or authentication.
- Matching every HTML repair and diagnostic guarantee of the CLI's parse5 validation.

## Candidate author experience

Illustrative only. The prototype entry point is `lib/browser/runtime.js`, but no release containing it has been published and this URL is not usable:

```html
<script
  type="module"
  src="https://cdn.example.invalid/npm/vjsrouter@VERSION/lib/browser/runtime.js"
  data-vjsrouter-layout="/_layout.html"></script>
```

A page includes the version-pinned script in its own HTML. The prototype reads configuration from the script element rather than relying on `document.currentScript`, which is not dependable for JavaScript modules. The layout remains a complete HTML document using `<!-- vjs:head -->` and `<!-- vjs:content -->`.

The CDN host and final attribute names are still design decisions. The eventual example must use a real, immutable, published version and must not tell users to load `latest` in production.

## Proposed composition contract

- Fetch the configured layout from the same origin as the page by default.
- Parse and validate the layout before changing the live document.
- Require one `vjs:head` marker directly inside `<head>` and one `vjs:content` marker inside `<body>`; reject unknown `vjs:` markers.
- Preserve the existing CLI contract where practical: page head nodes go into the head slot, page body nodes go into the content slot, page title and `lang` take precedence, and duplicate/conflicting charset or viewport metadata is rejected.
- Do not re-run page scripts simply because composition moved their live DOM nodes. The prototype rejects executable scripts in fetched layouts, permits JSON and JSON-LD data blocks, and excludes the runtime's own configuration script from composition. This is a deliberate supported-subset difference from CLI output.
- Prefer root-relative asset URLs in the shared layout for the initial mode. Relative assets resolve against the current page URL after insertion, which can break on nested routes unless the runtime implements and tests a deliberate URL-base policy.
- Do not intercept links. Browser refresh, direct navigation, back/forward, and opening a page in a new tab should keep native behavior.
- On failure, leave the original page DOM in place, issue a concise diagnostic, and optionally emit a documented custom event. Do not replace readable content with a blank screen or an error-only shell.

## Reliability requirements before publication

1. **Progressive fallback:** a complete page is readable with JavaScript disabled, the CDN unavailable, or the layout missing.
2. **Direct-route behavior:** deep links work only when the origin serves the requested HTML file. Document and test that prerequisite.
3. **Atomic composition:** validate configuration and layout slots before mutating the visible page; failures preserve the source document.
4. **Parity fixtures:** run shared layout fixtures through both the CLI composer and browser composer. Differences must be documented or eliminated for the supported subset.
5. **Browser testing:** test real Chromium, Firefox, and WebKit behavior, including a nested route, missing layout, network failure, JavaScript disabled, and normal links. A DOM simulator alone is not sufficient for release.
6. **Security and policy:** document the CDN `script-src` and same-origin `connect-src` CSP requirements. Offer version pinning and integrity metadata where supported. Never silently fetch and execute arbitrary third-party layout code.
7. **Performance:** measure compressed size and layout-fetch impact before setting a public budget. The runtime must have no Node imports and no runtime dependency graph.
8. **Package verification:** prove the browser entry is included in the npm tarball and loadable from the chosen CDN path before documenting the snippet.
9. **No regressions:** run the full existing cross-platform CLI, package, and docs checks. Browser mode must not change the generated output of build mode.

## Suggested implementation sequence

### Stage 0: Validate the problem

Ask HTML-first users to try the existing static workflow and describe the exact blocker. Confirm that shared layout reuse without Node/npm is a recurring need. If their only need is clean URLs, explain that ordinary folders and a static host already provide that without a script.

### Stage 1: Freeze the small contract

Resolve the open questions below. Write a short public-facing guide outline and decide whether browser mode's layout behavior is intentionally a supported subset of CLI composition.

### Stage 2: Verify the prototype in real browsers

The isolated browser entry and Playwright E2E harness now exist on main with no Node imports. Require passing Chromium, Firefox, and WebKit CI runs against shared fixtures, including scripts, stylesheets, nested routes, native navigation, JavaScript-disabled fallback, and failure handling. Do not advertise it or claim CDN availability while the artifact is unpublished.

### Stage 3: Review whether it earns support

Measure size, test fallback and host behavior, collect user feedback, review the additional maintenance/security burden, and decide whether to ship. Keep the feature optional if it ships.

### Stage 4: Version and document

Only after package and CDN verification, document an exact version-pinned URL, supported browsers, hosting requirements, CSP, failure behavior, supported layout semantics, and the distinction from CLI build mode. The release workflow now gates npm publication on browser E2E runs in Chromium, Firefox, and WebKit, alongside the cross-platform package and documentation checks.

## Open decisions and release gates

- **Layout scripts:** the prototype rejects executable scripts in the fetched layout and permits only `application/json` and `application/ld+json` data blocks. Page-owned scripts remain in their original live nodes; tests verify event listeners survive composition. Decide whether this restriction is acceptable for a supported version.
- **Base paths:** the prototype is root-mounted only. Decide whether to add tested `basePath` handling before a first supported release or ship the limitation explicitly.
- **Asset URLs:** root-relative URLs are the recommended first convention. Add URL rewriting only with a precise testable contract.
- **CDN provider:** choose a provider only after verifying the published npm artifact, correct MIME/CORS behavior for ESM, immutable version URLs, and integrity metadata.
- **Browser support and size:** establish minimum browser versions and a compressed-size budget, then test on real browsers. `happy-dom` coverage alone is not a release gate.
- **User value:** confirm that people need shared layout reuse without Node/npm. If their only need is clean URLs, ordinary folders and a static host already provide that without a script.
