# OpenCode task: build and verify a vjsRouter CDN demo

Copy this brief into OpenCode with the vjsRouter repository open at its root. Your job is to **build a small, polished consumer demo and prove that the published browser runtime works from the real CDN**, not from this repository's local build.

## Product context

vjsRouter is a static-first tool for ordinary HTML sites. Its established CLI supports file-based routes, a development server, validation, and static builds. Version `vjsrouter@0.3.0` adds an **experimental, opt-in browser layout runtime** for sites that want a shared HTML shell without running the CLI. Browser mode is deliberately not a client-side router and does not replace the CLI.

The owner reports **418 npm downloads this week**—a lovely milestone, but download counts are not evidence that the CDN artifact, browser composition, or site fallback works. Independently verify the package and CDN before claiming success.

## Read these files first

Use these as the source of truth, in this order:

1. `docs/browser-runtime.md` — public usage, exact script attribute, contract, CSP, and known limitations.
2. `src/browser/runtime.ts` — browser runtime implementation.
3. `lib/browser/runtime.js` — compiled package entry included by the release; inspect only for understanding/comparison. **Do not load this local file in the demo.**
4. `e2e/browser-runtime.test.mjs` — existing real-browser test patterns. These tests use the repository build and do not prove the public CDN works.
5. `package.json` — published version, files allowlist, and build/prepack scripts.
6. `src/html/compose.ts` and `docs/layouts-and-html.md` — CLI layout behavior and how it differs from the browser subset.
7. `docs/design/browser-runtime-mode-proposal.md` — historical design context only. It may lag the published release or CDN verification; prefer the implementation and public guide.

The browser runtime is compiled from `src/browser/runtime.ts` into `lib/browser/runtime.js`. It has no Node runtime imports. Package tests cover the entry and transfer-size ceilings; GitHub release gates exercise Chromium, Firefox, and WebKit. The existing browser E2E fixture uses the local compiled file, so your new demo must add an independent **published-package/CDN smoke test**.

## Your assignment

Create an isolated, hostable static demo at:

```text
examples/browser-runtime-cdn-demo/
```

Make it feel like a small real site rather than a test fixture—for example, a carefully art-directed **Lagos weekend/creative-neighborhood guide** with a home page, a nested guide page, and an about page. Use clearly illustrative/sample editorial entries; do not invent current event listings, business hours, prices, or claims about real venues. Prioritize accessible, responsive design and clear writing, but keep the app small enough that reviewers can understand every file.

Use complete, ordinary HTML documents. Let the browser runtime compose a common header/footer at page load. All important route content must already be present in each route document before JavaScript runs.

### Required site structure

At minimum include:

- `index.html`
- `places/index.html` (or another genuine nested route)
- `about/index.html`
- `_layout.html`
- `assets/site.css`
- a minimal `server.mjs`, npm scripts, and a README with run/test instructions
- an automated smoke test using a real browser if the environment supports one

Use normal links and folder-based page routes. A visitor refreshing a nested URL, using browser back/forward, or opening a link in a new tab must get a normal document navigation. Do not add a client-side router, History API navigation, app framework, bundler, or server-side rendering.

### Serve the demo from its own origin root

The browser runtime currently uses a root-relative layout URL (`/_layout.html`), and the demo uses root-relative asset and route URLs such as `/assets/site.css` and `/places/`. It does **not** support mounting the site under a URL prefix.

The repository itself has a parent path. If VS Code Live Server is launched from the repository root, it may open the demo at `/examples/browser-runtime-cdn-demo/` while the HTML still requests `/_layout.html`, `/assets/site.css`, and `/places/` from the server root. That produces a plain uncomposed page, missing CSS, or routes at the wrong URL. This is a mount-root mismatch, not a runtime/CDN failure.

Make the demo's own server set its document root to `examples/browser-runtime-cdn-demo/` and expose the site at `/`, for example `http://localhost:4173/`. Document this as the recommended command: `cd examples/browser-runtime-cdn-demo && npm run dev`. For VS Code Live Server, tell users to open the demo directory itself as the workspace and start Live Server from its `index.html`; do not launch it from the repository root and then browse the prefixed `/examples/...` path. Do not try to paper over this limitation with inconsistent relative paths or claim subpath/basePath support.

The server should support a `--missing-layout` mode that returns 404 for `/_layout.html` so the progressive fallback can be tested. Keep the implementation dependency-free and similar to this contract:

- Use Node's `node:http`, `node:fs/promises`, `node:path`, and `node:url` modules; set the static root to the server file's own directory.
- Default to `HOST=0.0.0.0` and `PORT=4173`; log the root URL and whether fallback simulation is active.
- Accept only `GET` and `HEAD` (return 405 otherwise). Resolve `/` and directory requests to `index.html`; allow an optional `.html` suffix only if documented.
- Decode the URL path safely, normalize it, resolve it under the demo root, and reject any path that escapes that root. Handle malformed percent-encoding as a 400 or 404, not an uncaught server error.
- Return real 404s for missing assets/routes, correct MIME types for HTML/CSS/JS/JSON/SVG/images, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store` for this development server.
- In `--missing-layout` mode, return a 404 for only `/_layout.html`; all other pages/assets should continue working.
- Send a narrow CSP response header that permits same-origin assets, the jsDelivr module (`script-src 'self' https://cdn.jsdelivr.net`), and same-origin layout fetches (`connect-src 'self'`). Avoid broad `unsafe-eval` and unnecessary third-party origins.

Add scripts such as `npm run dev` and `npm run dev:missing-layout`, and make the README spell out that Live Server must be rooted at the demo directory, not the repository directory.

### Use the published CDN URL—never a local fallback

The page script must point to the immutable, version-pinned release URL:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/npm/vjsrouter@0.3.0/lib/browser/runtime.js"
  data-vjsrouter-layout="/_layout.html"
  crossorigin="anonymous"></script>
```

If you add Subresource Integrity, calculate its hash from the **actual downloaded CDN response** and verify the bytes match the v0.3.0 npm tarball. Do not guess a hash. Keep the version pinned; never use `latest` in the demo.

Do not import `src/browser/runtime.ts`, `lib/browser/runtime.js`, or a locally installed `vjsrouter` runtime in the browser demo. Do not intercept the CDN request and fulfill it with local bytes. Tests may compare CDN bytes against the npm tarball, but browser pages must load the runtime from jsDelivr.

First establish the release artifact and delivery path:

1. Check `npm view vjsrouter@0.3.0 version dist.tarball`.
2. Download/inspect the published tarball and confirm it contains `package/lib/browser/runtime.js`.
3. Fetch the exact jsDelivr URL. Record status, final URL, `Content-Type`, `Access-Control-Allow-Origin`, and SHA-384 (if using SRI). A module script loaded cross-origin requires usable CORS headers and a JavaScript MIME type.
4. In the real browser, confirm the network panel/request log shows the runtime coming from `cdn.jsdelivr.net`; independently confirm the layout is fetched from the demo's same origin.
5. If npm or CDN access is unavailable, stop short of a pass: keep the test clearly marked **blocked**, include the observed error and manual reproduction steps, and do not silently switch to a local runtime.

### Runtime contract to demonstrate

- Each route is a complete HTML document with its own `<title>`, useful `<main>` content, and non-JavaScript fallback.
- Put the configured module script directly inside `<head>` or `<body>` on every route that uses composition.
- `_layout.html` is also a complete HTML document and contains exactly one `<!-- vjs:head -->` directly in `<head>` and one `<!-- vjs:content -->` inside `<body>`.
- Use root-relative layout asset links such as `/assets/site.css`; the initial runtime does not rewrite relative paths or implement `basePath`.
- The page's title/language take precedence; matching charset/viewport metadata is deduplicated.
- Executable scripts in the fetched layout are rejected. Do not put executable scripts in the layout; JSON/JSON-LD data blocks are allowed. Keep app behavior in page-owned scripts only if genuinely needed.
- Layout fetch is same-origin. `file://` is not supported. The runtime does not discover routes, validate the project, build output, rewrite assets, or intercept links.
- On missing/invalid layout or composition failure, the original page remains readable and the runtime reports a warning. JavaScript-disabled pages should still show meaningful route content, even though the shared shell will be absent.

### Security and serving requirements

- Run the demo over HTTP, not `file://`.
- Prefer a tiny Node built-in static server with no runtime dependencies; bind to `0.0.0.0`, honor a configurable `PORT`, serve correct MIME types, reject path traversal, and return real 404s for missing files rather than disguising them as the home page.
- The same-origin layout request needs `connect-src 'self'`. Permit the CDN origin in `script-src` without adding broad `unsafe-eval` or weakening other directives. Avoid external fonts, analytics, APIs, and other network dependencies so the test measures only the runtime CDN and the same-origin layout.
- Provide a local-only way to simulate a missing layout or blocked CDN for fallback tests; do not change the production page URL or substitute another runtime.
- Do not publish anything, change package versions, create/move/delete Git tags or GitHub releases, or alter npm credentials/settings.

## Acceptance tests

Automate as much as possible. At minimum, test Chromium if available; add Firefox/WebKit if practical. A DOM emulator alone is not enough for the CDN claim.

1. **Real CDN composition:** load the home page, observe a successful module request to the exact jsDelivr URL, wait for the shared shell, and verify page-specific content is in the content slot.
2. **Nested direct URL:** navigate directly to and refresh the nested route; verify the shared shell, title, route content, and CSS all load.
3. **Normal navigation:** click a normal anchor to another page, then verify browser back/forward and full-document behavior. Confirm there is no `pushState`/route interception.
4. **No-JS fallback:** disable JavaScript and verify each direct route still has readable content and normal links.
5. **Missing layout:** keep the CDN runtime enabled but return 404 for the layout; verify original content remains and a vjsRouter warning is observable.
6. **Blocked CDN:** block only jsDelivr in the test browser; verify source page content remains readable. Report browser-level load errors separately from runtime warnings (the runtime cannot warn if it never loaded).
7. **CSP:** run with the narrow policy documented in the README; confirm the CDN module and same-origin fetch work without a CSP violation.
8. **Package integrity:** compare the CDN artifact to the package tarball. If SRI is added, verify the browser accepts the exact hash.

Use deterministic assertions (not arbitrary sleeps), close servers and browsers reliably, and make the tests fail if the runtime request came from local `lib/` or was fulfilled by a mock. Do not weaken the existing library tests to make the demo pass.

## Changes and reporting

Keep all demo-only files under `examples/browser-runtime-cdn-demo/`. Avoid edits to the library runtime/API. If you find a genuine runtime bug, reproduce it with a focused test and report it separately rather than changing the library in this demo task. If the public README/browser guide still contains a pre-release notice, call that out and propose the smallest doc correction; do not claim the CDN is live solely because npm lists v0.3.0.

Before finishing:

- Run the demo's static checks and browser smoke tests; run the repository's existing relevant browser/package tests if feasible.
- Report the exact package version, CDN URL, response headers/status, browser and version, tested routes, commands/results, and any environmental blocks.
- Include screenshots or a short screen recording only if the environment can capture them reliably.
- State explicitly whether the CDN test **passed**, **failed**, or was **blocked**. Do not report package-download counts as a test result.
