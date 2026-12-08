# Project status and next steps

This document is the persistent handoff for the current vjsRouter scaffold: what has been implemented, what has been verified, what remains open, and what to resume next. Update it when a meaningful feature or decision lands.

## Product status

vjsRouter is a static-first tool for organizing ordinary HTML pages. The first public release, `vjsrouter@0.1.0`, is published under the owner-approved MIT license. Registry metadata confirms the `vjsrouter` executable mapping, and a clean temporary consumer installed the package and ran `vjsrouter --version` successfully. The published tarball contains the original getting-started and three design-contract guides, but not the six newer public guides or the new `init` command in the current source; neither can be added to immutable `0.1.0`. The current branch adds a generic starter initializer and includes its templates in the package allowlist. `package.json` and the lockfile now identify this candidate as `0.2.0`; the npm normalization warning did not remove the released CLI entry.

The docs site is live at `https://vjsrouter.vercel.app/`. The dedicated Vercel production deployment for the merged docs update reached `READY` and was promoted; its build generated all 13 pages. Automated Git deployment is disabled, so future docs changes need a manual production redeploy.

## Implemented behavior

### Project initializer (v0.2.0 candidate; locally verified; pending review and release)

- `vjsrouter init [directory]` scaffolds a branded but generic HTML starter with a welcome route, About page, shared layout, custom 404, local logo and stylesheet, README, `.gitignore`, npm scripts, and a project-local vjsRouter dependency.
- It supports `--no-install`, preserves an existing `.git` directory, rejects non-empty targets instead of overwriting, and reports follow-up commands. The starter is intentionally not a portfolio or framework-specific template.
- The initializer, starter files, and all current public guides must be included in the `0.2.0` package. The command is not available in the immutable npm `0.1.0`; do not describe it as live until `0.2.0` is published.
- Local verification is complete: 102 product tests, type checks, check/build, packed-consumer scaffold/check/build, package dry-run, and docs-site check/build and base-path link/asset checks pass. Remaining release work: obtain branch CI/review, update the package version, manually publish the new version, and deploy the documentation changes when appropriate.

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

- Product tests: 102 total, run by `npm test`; coverage includes direct and packed-consumer initializer smoke tests plus packed-install and getting-started smoke tests, CLI exit/output-channel behavior, invalid-PORT and Windows drive/UNC config-path handling, Windows-authored directory separator consistency across check/build/watch, concise dev-server bind failures, structured runtime page/asset read logs, watcher state retention of classified update errors without browser leakage, the internal diagnostics-contract code inventory guard, and structured config/route/HTML/layout/CSS/build error codes and contexts, distinction between malformed config and config, directory-validation, page-tree, public-tree, and render-source read failures, plus preservation of build snapshot errors across rendering and page/public input-removal races, page-source/CSS-check/fingerprint-verification read denials, final discovery verification read errors, and nested staging/lock cleanup failure recovery, route policy, byte-for-byte representative HTML/CSS rewrite fixtures, CSS escapes and malformed unquoted URL preservation, and seeded plus malformed-candidate CSS/srcset invariants, HTML5 parser repair and duplicate-attribute rejection, deeply nested HTML/CSS parser traversal, 5,000-attribute rewrite byte preservation, layout-slot edge cases in inert templates and deterministic composition, build snapshot validation, page/public removal races, staged HTML/CSS/asset write failure injection, public asset access-denial classification, build output-parent/staging setup failures, build-lock metadata/cleanup error aggregation, and transaction failure/crash injection plus output-path rejection/recovery, watcher bursts, quick-repair convergence, startup/runtime watcher retry, silent-event reconciliation, directory replacement/disappearance/reappearance, large-asset streaming, and HTTP request/connection/SSE limits and shutdown.
- Historical CI: Node.js 22.18 and 24.x on Ubuntu, macOS, and Windows; PR #12 passed all six matrix jobs and both configured security checks. The docs PR #33 and package-metadata PR #34 passed the configured Ubuntu/macOS/Windows Node 22/24 tests, docs CI, CodeQL, and configured security checks. Latest initializer-branch local verification: all 102 product tests passed; type checks, project check/build, isolated packed-consumer scaffolding/check/build, package dry-run, `git diff --check`, and Astro check/build plus root and `/vjsRouter` base-path link/asset verifications passed on Linux. The docs checks used Node 24 because the installed Node 22.22.3 is below the website's declared >=22.23.4 minimum. Node 24.23.0 also passed root type/check/build. The documentation site passed `astro check`, both root and `/vjsRouter` static asset/base-path builds, and a full dependency audit (0 vulnerabilities) on Node 24.23.0. The 3-pass seven-case stress run and 10-round same-process soak passed on Linux; selected FS watcher/TCP handles returned to zero after every round. These local results do not replace the configured Ubuntu/macOS/Windows matrix.
- Other local gates used for recent changes: `npm run check:types`, `npm run check`, `npm run build`, `npm pack --dry-run`, `npm audit --omit=dev` (0 production vulnerabilities at last run), and `git diff --check`.
- Phase 8 runtime ownership review: `engineering/runtime-resource-ownership.md` inventories build, HTTP, SSE, watcher, and benchmark resources plus intentionally detached promises. `npm run stress` repeats seven existing crash/recovery, concurrency, server shutdown/limits, watcher retry/reconnect, and burst/close tests in separate Node processes. The default three-pass run and an extended ten-pass run passed all 21 and 70 executions respectively on Linux; each child process exited normally. All 98 tests also passed under `NODE_OPTIONS='--unhandled-rejections=strict --trace-warnings'` with no warnings. The separate `npm run soak -- 100` lifecycle exercise also completed 100 same-process watcher/server/request/edit/build cycles on Linux; all sampled FS watcher/TCP handles returned to the zero baseline after each round. In the latest 100-round run, process RSS peaked at 76.5 MiB and measured 76.5 MiB afterward (baseline about 65 MiB; process-wide and GC-dependent). These are selected-handle and process-wide memory observations, not a formal leak proof or cross-platform result. A parser boundary review also fixed recursive HTML-tree and CSS-value traversals that overflowed on deeply nested inputs; iterative processing is now covered at 12,000 levels through HTML base-path rewriting/layout composition and CSS declaration/`@import` rewriting. Project file/tree sizes remain unbounded by an arbitrary quota; `engineering/parser-runtime-boundaries.md` records the allocation profile and rationale.
- The isolated layout and route experiments have 18 tests between them, run separately from `npm test`; they are historical comparison spikes, not currently part of the CI test command.
- A reference static-mount integration test verifies that a prefixed build works when a host maps the prefix to the build directory. It is not a real-provider deployment test.

## Open decisions and remaining work

### 1. Public documentation site — expanded guide live

The dedicated Vercel project `vjsrouter` serves `https://vjsrouter.vercel.app/`. Latest production deployment `dpl_3C49aVTrGkYo21awoa1vdLQkaTqr`, built from merged `main` commit `7df376555c0831298aee814ca79f0e766335ec02`, reached `READY`, was promoted, and received the production alias. Its build generated all 13 pages, including the updated release-status copy. The separate `vjsrouter-preview` project was not repurposed. Vercel confirms the deployment is ready; an independent external HTTP smoke check was not available from this environment.

Vercel's automatic Git deployment creation is disabled. Future documentation changes need a manual production deploy from the dedicated `website` project, followed by HTTP checks for `/`, `/docs/`, a guide, the sitemap, robots, and a missing URL.

The merged docs update expands the docs index and site-wide search; adds canonical metadata, a 404 page, `robots.txt`, and a sitemap; and verifies routes, same-site links, metadata, fonts, and root plus `/vjsRouter` base paths. Local gates and hosted CI passed. PR #34 updated npm release messaging and was merged; its homepage and guide copy are now part of the latest production deployment.

### 2. Initial npm release — published; follow-up package contents needed

The first public release `vjsrouter@0.1.0` is now available from npm. Although the initial terminal output included an authentication prompt and a processing notice, the registry later exposed version `0.1.0`. `npm view` confirms the `vjsrouter` bin mapping; installing the published package into a clean temporary consumer and running `vjsrouter --version` succeeded. npm normalized the `bin` and repository fields; it did not remove the released CLI.

Audit of the immutable `0.1.0` tarball found only `docs/getting-started.md` and the three design-contract guides. It does not contain the six newer public guides or the initializer. The current `0.2.0` candidate includes those guides and the starter templates; do not attempt to overwrite `0.1.0`.

The release workflow triggers on a published GitHub Release and publishes to npm through Trusted Publishing after its test, docs, and security gates. Choose one release path for `0.2.0`: publish a GitHub Release tagged `v0.2.0` to let that workflow publish, or manually publish the npm package and do not publish a matching GitHub Release (otherwise the workflow will attempt to publish the same version again). The owner approved MIT with `Copyright © 2026 Odejobi Abiola Samuel`; `package.json` retains public access and provenance configuration.

### 3. Onboarding

- `docs/getting-started.md` covers npm installation, local-tarball testing, a complete minimal site, routes, shared layout, configuration, dev/build/check commands, and static-host notes. Its page, layout, CSS, and config examples are assembled into temporary sites and validated/built by a Node test; this and the full matrix have passed.
- The README and getting-started guide distinguish normal npm installation from local tarball testing before a future publication.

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

Work on the active Arena branch. Open a PR to `main` only after local gates pass and the change has a clear scope. Wait for the full CI matrix and security checks; merge only when the PR is mergeable and checks are green. Squash merge has been the established choice for the recent PRs. The owner authorized the first package publication and the docs deployment; both have now completed. Future package releases and manual docs redeploys must follow the project's release and deployment checks.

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
