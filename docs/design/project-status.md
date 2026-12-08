# Project status and next steps

This document is the persistent handoff for the current vjsRouter scaffold: what has been implemented, what has been verified, what remains open, and what to resume next. Update it when a meaningful feature or decision lands.

## Product status

vjsRouter is an early, private, unreleased static-first experiment for organizing ordinary HTML pages. It is a useful vertical slice, not a stable product API. The package is currently `vjsrouter@0.1.0` with `"private": true`; the owner has selected the MIT license, but no npm publish has been performed or authorized.

## Implemented behavior

### Routes and output

- Concrete `index.html` files map to slash-terminated routes and matching directory-index output, using one discovered manifest for build and development.
- The root page is required. Optional `_layout.html` and `404.html` files are reserved at the pages root.
- Route directories currently use lower-case ASCII letters and digits separated by single hyphens. Malformed/unsafe request paths and unsupported page files are rejected; symlinks in page and public trees are rejected. The dev server validates the original request target before URL-parser normalization and before matching assets or development endpoints, so encoded dot-segment aliases are rejected consistently.
- The static build emits ordinary files, copies public assets, checks output collisions, stages output before replacing the previous build, and emits a built-in 404 when no custom page exists.

### Configuration and deployment paths

- Optional `vjsrouter.config.json` settings: `pagesDirectory`, `publicDirectory`, `outputDirectory`, and `basePath`.
- Defaults are `src/pages`, `public`, `dist`, and `/`. Paths are validated for overlap, protected locations, and symlink components.
- A non-root `basePath` is normalized to a trailing slash and prefixes route and asset URLs without changing the build's relative file tree.
- Supported root-relative HTML URL attributes include `href`, `src`, `action`, `formaction`, `poster`, `cite`, `data`, `background`, `manifest`, and `xlink:href`, including the SVG namespace form. `srcset` and `imagesrcset` are rewritten candidate by candidate. Root-relative CSS `url(...)` and `@import` references are handled in inline styles, `<style>` blocks, and public CSS files; `url()` matching is case-insensitive, including nested functions.
- JavaScript-generated URLs, `srcdoc`, arbitrary text, and meta-refresh content are intentionally not rewritten. Callers must account for the base path in those cases.

### Layouts and development

- Pages and layouts must be complete HTML documents. One optional project-wide layout uses `<!-- vjs:head -->` and `<!-- vjs:content -->` slots; duplicate/misplaced/unknown markers are checked through inert template content, while marker-like page comments are preserved. HTML5 optional-tag repair is deterministic; duplicate attributes are rejected instead of silently discarded. Per-page/nested layouts are not implemented.
- Page title and `lang` take precedence when supplied. Matching charset/viewport metadata is deduplicated; conflicts and duplicates are errors.
- Parsing/serialization may normalize formatting when a layout is used. At the default root base path, no-layout page HTML is emitted byte-for-byte; configured base paths still rewrite supported URLs.
- The development server shares the manifest, watches config/pages/public changes, serves a development-only reload client and SSE endpoint, and pauses with HTTP 503 after invalid edits until recovery. Subscriber and update-callback failures are reported without blocking remaining listeners or stopping future refreshes. Reported `fs.watch` setup/runtime errors are surfaced and retried with bounded exponential backoff; a 10-second metadata reconciliation scan detects ordinary changes even when a native event is silently lost, while same-size rewrites preserving all observed metadata remain outside its guarantee. Native behavior varies by platform/filesystem.

## Verification status

- Product tests: 98 total, run by `npm test`; coverage includes packed-install and getting-started smoke tests, CLI exit/output-channel behavior, invalid-PORT and Windows drive/UNC config-path handling, Windows-authored directory separator consistency across check/build/watch, concise dev-server bind failures, structured runtime page/asset read logs, watcher state retention of classified update errors without browser leakage, the internal diagnostics-contract code inventory guard, and structured config/route/HTML/layout/CSS/build error codes and contexts, distinction between malformed config and config, directory-validation, page-tree, public-tree, and render-source read failures, plus preservation of build snapshot errors across rendering and page/public input-removal races, page-source/CSS-check/fingerprint-verification read denials, final discovery verification read errors, and nested staging/lock cleanup failure recovery, route policy, byte-for-byte representative HTML/CSS rewrite fixtures, CSS escapes and malformed unquoted URL preservation, and seeded plus malformed-candidate CSS/srcset invariants, HTML5 parser repair and duplicate-attribute rejection, deeply nested HTML/CSS parser traversal, 5,000-attribute rewrite byte preservation, layout-slot edge cases in inert templates and deterministic composition, build snapshot validation, page/public removal races, staged HTML/CSS/asset write failure injection, public asset access-denial classification, build output-parent/staging setup failures, build-lock metadata/cleanup error aggregation, and transaction failure/crash injection plus output-path rejection/recovery, watcher bursts, quick-repair convergence, startup/runtime watcher retry, silent-event reconciliation, directory replacement/disappearance/reappearance, large-asset streaming, and HTTP request/connection/SSE limits and shutdown.
- Historical CI: Node.js 22.18 and 24.x on Ubuntu, macOS, and Windows; PR #12 passed all six matrix jobs and both configured security checks. Current cumulative branch changes have not yet run in hosted GitHub Actions. Latest local verification: all 98 product tests passed on Node 22.18.0; type checks, project check/build, isolated package install, package dry-run, production audit (0 vulnerabilities), and `git diff --check` passed on Linux. Node 24.23.0 also passed root type/check/build. The documentation site passed `astro check`, both root and `/vjsRouter` static asset/base-path builds, and a full dependency audit (0 vulnerabilities) on Node 24.23.0. The 3-pass seven-case stress run and 10-round same-process soak passed on Linux; selected FS watcher/TCP handles returned to zero after every round. These local results do not replace the configured Ubuntu/macOS/Windows matrix.
- Other local gates used for recent changes: `npm run check:types`, `npm run check`, `npm run build`, `npm pack --dry-run`, `npm audit --omit=dev` (0 production vulnerabilities at last run), and `git diff --check`.
- Phase 8 runtime ownership review: `engineering/runtime-resource-ownership.md` inventories build, HTTP, SSE, watcher, and benchmark resources plus intentionally detached promises. `npm run stress` repeats seven existing crash/recovery, concurrency, server shutdown/limits, watcher retry/reconnect, and burst/close tests in separate Node processes. The default three-pass run and an extended ten-pass run passed all 21 and 70 executions respectively on Linux; each child process exited normally. All 98 tests also passed under `NODE_OPTIONS='--unhandled-rejections=strict --trace-warnings'` with no warnings. The separate `npm run soak -- 100` lifecycle exercise also completed 100 same-process watcher/server/request/edit/build cycles on Linux; all sampled FS watcher/TCP handles returned to the zero baseline after each round. In the latest 100-round run, process RSS peaked at 76.5 MiB and measured 76.5 MiB afterward (baseline about 65 MiB; process-wide and GC-dependent). These are selected-handle and process-wide memory observations, not a formal leak proof or cross-platform result. A parser boundary review also fixed recursive HTML-tree and CSS-value traversals that overflowed on deeply nested inputs; iterative processing is now covered at 12,000 levels through HTML base-path rewriting/layout composition and CSS declaration/`@import` rewriting. Project file/tree sizes remain unbounded by an arbitrary quota; `engineering/parser-runtime-boundaries.md` records the allocation profile and rationale.
- The isolated layout and route experiments have 18 tests between them, run separately from `npm test`; they are historical comparison spikes, not currently part of the CI test command.
- A reference static-mount integration test verifies that a prefixed build works when a host maps the prefix to the build directory. It is not a real-provider deployment test.

## Open decisions and remaining work

### 1. Provider deployment verification — deployment ready; HTTP/base-path checks remain

The user authorized a dedicated Vercel preview project only and no custom domain. Project `vjsrouter-preview` (`prj_WfiLkyXxhnqlGTUB1hWDsfSYWsZY`, team `team_IrLJPmu42DXsfG4KW3zS3JI0`) is configured with `npm ci`, `npm run build`, and `dist`. Earlier file/Git-source deployment attempts through the connector failed because it could not send the first-deployment `projectSettings` object: the connector accepts a string or null, while Vercel requires an object. Those failures are historical; a deployment has since been created through the user's Vercel CLI.

The user ran `vercel login`, linked the existing project `cti16/vjsrouter-preview`, and then ran `vercel deploy --yes`. Vercel CLI 60.1.1 created deployment `dpl_HpRjCdtTnCbmNBb6WzPktWT2qSXm` (`https://vjsrouter-preview-mj9wn0n4g-cti16.vercel.app`) in `READY` state. Because it was the project's first deployment, Vercel explicitly assigned it to **Production**, and assigned the default project aliases `vjsrouter-preview.vercel.app` and `vjsrouter-preview-cti16.vercel.app`. This is a production-target deployment inside the dedicated `vjsrouter-preview` project, not a deployment to a separate production project. The deployment metadata marks it `public: false`; the project has SSO protection. No custom domain was added. The user was informed that this first deployment is Production and indicated no immediate concern; that does not authorize further production-target deployments or a custom domain. Per Vercel CLI output, future `vercel deploy` runs default to Preview unless `--prod` is used. Do not use `--prod`.

The deployment metadata identifies source ref `main`, commit `13d94f36833259f293581ae1fe32076fc1bc662f`, and `gitDirty: 1`; this is not a clean deployment of the active Arena branch. The Vercel deployment file listing confirms the built tree contains `dist/index.html`, `dist/about/index.html`, `dist/assets/site.css`, and `dist/404.html`. This verifies artifact presence only, not HTTP routing or status behavior. Current config is root base path; a non-root base-path deployment has not been made. The Vercel connector does not provide a request/fetch operation, and the deployment is protected, so HTTP assertions have not yet been made.

Next: deploy the intended clean source as a **Preview** from the active branch (verify local branch and `git status` first; omit `--prod`), then use an authenticated Vercel CLI request or browser session to test `/`, `/about/`, the CSS asset, `/about` canonical slash behavior, and a missing route. For non-root coverage, create a Preview build with an explicit non-root `basePath` and test its nested route and asset URLs as well. Keep the default project-only domain and do not promote a subsequent deployment to Production. Do not claim provider support from the reference adapter or file-tree listing alone.

Local gates were rerun on Node.js 22.22.3 before the deployment: all 32 tests, type checks, project check, build, package dry run, production dependency audit (0 vulnerabilities), and `git diff --check` passed. They establish local readiness, not provider HTTP behavior. The unrelated `ctrotech-dashboard` project was not used.

### 2. Package/release readiness — technical checks pass; publication decisions block release

- An automated isolated packed-install smoke test runs as part of `npm test`: it packs the compiled package, installs the tarball into a temporary consumer, invokes the installed `vjsrouter` CLI for `check` and `build`, and inspects the generated home and 404 pages. It passed the complete Ubuntu/macOS/Windows × Node 22.18/24 matrix and both configured security checks in PR #8.
- Latest local package gate: the isolated consumer test verifies the `LICENSE` file and MIT metadata ship with the package, alongside `README.md`, `lib/`, and only the getting-started, route, configuration, and base-path documents. It also enforces README-linked docs are present and internal project-status, product-brief, performance-baseline, and layout-spike materials are excluded. `npm audit --omit=dev` reports 0 production vulnerabilities. Re-run `npm pack --dry-run --json` during the final release review; this work does not publish the tarball.
- A clean-source audit found that packing before `build:tool` omitted all compiled `lib/` files, leaving the declared CLI entry point missing. The manifest now has a `prepack` hook that builds the CLI, and the package smoke test stages a source-only checkout with no `lib/`, copies the already-installed dependencies, packs it, then installs and exercises that tarball. The getting-started guide now relies on this safer pack lifecycle.
- The CLI now reports its own package version with `--version`, `-v`, or `version`; the isolated installed-package test exercises all three forms. Config parsing tolerates a UTF-8 BOM, which is commonly emitted by Windows PowerShell when creating JSON files.
- The package stays `private: true`; no publish has been performed. The owner approved MIT with `Copyright © 2026 Odejobi Abiola Samuel`; `LICENSE` and the manifest SPDX field are now in place. The manifest also has owner-supplied author, description, repository, bugs, and keyword metadata plus public/provenance publish settings. `homepage` remains unset pending an approved support/deployment destination.
- The user confirmed they personally unpublished `vjsrouter`; the registry's `Unpublished on 2026-06-11` response is expected, and name ownership is no longer an open blocker. No registry operation was performed.
- The package allowlist now excludes `docs/design/project-status.md` and the other internal design/performance records, including Vercel operational history. An isolated source-only pack test verifies those files are absent and every local documentation link in the README resolves inside the tarball.
- Remaining release decisions: retain the current unscoped `vjsrouter` package name or adopt a scope, public support contact/channel, versioning/changelog policy, whether to add a homepage, and who is authorized to publish. The owner-provided author identity and MIT copyright notice are applied. The current package allowlist is intentionally minimal and tested; confirm it during release review. Keep the package private until the remaining decisions, repository protections, npm trusted-publisher setup, and an explicit publication authorization are complete.
- The custom Astro documentation site is implemented in `website/`; it loads the maintained Markdown guides rather than duplicating them. Astro 7.4.14 + Tailwind v4 is checked and statically built at `/` and `/vjsRouter`, including generated utility CSS, routes, and self-hosted font assets. CI runs its docs checks on Node 24. The Pages workflow builds on main pushes, but only deploys after manual dispatch from main; no Pages settings change or deployment was performed.

### 3. Onboarding

- `docs/getting-started.md` walks through the local private tarball, a complete minimal site, routes, shared layout, configuration, dev/build/check commands, and static-host caveats. Its page, layout, CSS, and config examples are assembled into temporary sites and validated/built by a Node test; the full test passed CI on Ubuntu/macOS/Windows with Node 22.18/24 in PR #9.
- The README links to the guide. Keep its private/unreleased installation caveat explicit until a release is actually available.

### 4. Route policy — decided for v0.1

- Keep route directories lower-case ASCII kebab-case (`about`, `getting-started`, `v2`); reject Unicode, uppercase, dots, underscores, and malformed hyphen use. Do not normalize, transliterate, or silently rename paths. This applies only to route folders; Unicode page content remains supported.
- Rationale and the full route contract are in `docs/design/route-contract.md`; the route discovery tests cover composed and decomposed Unicode examples and accepted valid segments.
- Revisit only if real users demonstrate this blocks meaningful projects; specify normalization, percent-encoding, case-collision, and cross-platform filesystem rules before adding Unicode.

### 5. Performance and coverage

- `npm run benchmark` generates three disposable workloads (root/layout, non-root/CSS rewrite/layout, and root/no-layout) and measures discovery, check/build distributions, last/missing route lookup, sequential dev requests, and 20 ms sampled peak memory. The expanded 1,000-route/200-asset baseline is recorded in `docs/design/performance-benchmark.md`; it is exploratory, single-machine evidence, not a CI threshold. A profile-backed change replaced the output-collision checker’s quadratic descendant scan with a case-folded prefix index; an isolated 5,002-path microbenchmark measured a 93.5% lower median over seven runs. HTML rewrite output assembly now joins source spans once rather than repeatedly copying the full string; synthetic 5,000/10,000-attribute medians fell from 609/2,030 ms to 26/53.5 ms. Both are scoped algorithm microbenchmarks, not end-to-end speedup claims; repeat with matching workloads before proposing another hot-path change.
- HTML/CSS URL rewriting now has dedicated coverage for every supported URL attribute, `srcset`/`imagesrcset`, SVG `xlink:href`, prefix boundaries, CSS imports/nested/case-insensitive `url()` functions, source preservation, and intentional non-rewrite zones. It remains a deliberately bounded contract, not exhaustive browser-conformance coverage.
- No browser-based tests are needed for the current no-client-router promise; add them before introducing client-side navigation.

## Intentionally deferred scope

Dynamic/catch-all routes, route aliases, nested/per-page layouts, client-side route interception, server rendering, API/auth/database features, component frameworks, plugins, and monorepo support are not current goals. Revisit only with a concrete product requirement and a static-generation story.

## PR and merge discipline

Work on the active Arena branch. Open a PR to `main` only after local gates pass and the change has a clear scope. Wait for the full CI matrix and security checks; merge only when the PR is mergeable and checks are green. Squash merge has been the established choice for the recent PRs. Do not publish the private package as part of ordinary repo changes.

## Recent merged milestones

- PR #3: configurable project directories, base-path support, dev watching/live reload, and cross-platform CI.
- PR #4: reference static-mount integration test and clearer host-verification boundary.
- PR #5: expanded layout composition coverage and documented scaffold decision.
- PR #6: root-relative `imagesrcset` rewriting.
- PR #7: project-status handoff and open-work inventory.
- PR #8: isolated packed-package installation and CLI smoke test.
- PR #9: tested getting-started guide, linked from the README.
- PR #10: recorded the v0.1 ASCII-only route policy and added cross-platform edge-case coverage.
- PR #11: added a reproducible synthetic performance benchmark and recorded baseline.
- PR #12: expanded HTML/CSS URL rewrite coverage and fixed SVG `xlink:href` plus case-insensitive CSS `URL()` handling.
