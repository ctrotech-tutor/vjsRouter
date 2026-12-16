# Project status and maintainer handoff

This is the current maintainer handoff, checked against the merged `main` source, npm registry, GitHub release, release workflow, and the Vercel project configuration. It is not a historical snapshot; record dated or version-specific history in the changelog and engineering notes instead.

## Current release

- **npm:** `vjsrouter@0.4.0` is the `latest` release. Its npm registry metadata identifies merged `main` commit `187c5d8c50536ba89d9cf0cea4d870ea6ca23081`; the matching GitHub Release `v0.4.0` is published with Trusted Publishing provenance.
- **Release scope:** v0.4.0 adds `vjsrouter recover` for inspecting interrupted build transactions, restoring a recorded previous output when the output path is missing, or archiving lock metadata while keeping the current output. Mutations require explicit no-build confirmation; ambiguous paths are refused and staging/backup trees are preserved.
- **Product:** vjsRouter is a static-first CLI for organizing ordinary HTML pages. It checks projects, serves routes during development, builds portable static files, and now offers explicit interrupted-build recovery; it does not require a browser-side router or framework.
- **Browser runtime:** the optional shared-layout runtime first shipped experimentally in v0.3.0. It remains experimental and is separate from the supported CLI workflow. The public browser guide intentionally pins its example to the v0.3.0 CDN artifact used in a manual demo smoke test; local browser E2E coverage does not establish CDN/provider compatibility.
- **Documentation site:** automatic Vercel Git deployments are disabled. After updating the version-sensitive guides, deploy the merged `main` source to Production and verify the `vjsrouter.vercel.app` alias, rendered homepage/version, and changed guide; do not assume npm publication updated the site.

## Public documentation and website

- The maintained user guides live in `docs/`. `website/src/content.config.ts` selects the public subset rendered on the docs site and included in the package; internal project-status notes and design spikes are not rendered.
- The homepage release banner, site footer, and `llms.txt` read the root `package.json` version at build time. `website/scripts/verify-base.mjs` checks that the generated home page and footer match that version so a future build cannot quietly ship old release copy.
- The public site is <https://vjsrouter.vercel.app/>. Its Vercel project is rooted at `website`, reads source guides from `../docs`, and has automatic Git deployment creation disabled. After documentation changes merge to `main`, manually deploy the current `main` source to Production and verify the home page, docs index, changed guide, sitemap, robots file, and 404 route. Do not assume a merge or npm release updated the live site; confirm the Production deployment and rendered version independently.
- Keep `website/README.md`, `website/vercel.json`, and the production project's root, build, output, and base-path settings aligned. `vjsrouter-preview` is a separate project and is not the public docs deployment.

## Current product contract

- Concrete `index.html` page files map to canonical slash-terminated routes. The root page is required; root `_layout.html` and `404.html` are reserved.
- Route folders use lower-case ASCII letters/digits in single-hyphen-separated segments. Unsupported page files, unsafe request targets, and symlinks in page/public trees are rejected. The detailed contract is `docs/design/route-contract.md`.
- Optional `vjsrouter.config.json` settings are `pagesDirectory`, `publicDirectory`, `outputDirectory`, and `basePath`; defaults are `src/pages`, `public`, `dist`, and `/`. A non-root base path prefixes URLs without changing the output tree.
- Pages and the optional project-wide layout are complete HTML documents. Layout composition uses `<!-- vjs:head -->` and `<!-- vjs:content -->`; per-page/nested layouts are not supported. Parsing may normalize formatting when composition is required.
- Supported root-relative HTML/CSS URL rewriting and explicit exclusions are documented in [HTML & layouts](../layouts-and-html.md) and the [base-path contract](base-path-contract.md). JavaScript-generated URLs, `srcdoc`, arbitrary text, and meta-refresh content are not rewritten.
- The development server watches configuration, pages, and public files; invalid project edits pause serving with HTTP 503 until recovery. Native watcher behavior varies by platform/filesystem, so recovery and reconciliation behavior—not every native event—is the guarantee.
- Dynamic/catch-all routes, aliases, nested layouts, client-side route interception, server rendering, APIs/auth/databases, plugins, component frameworks, and monorepo support are outside the current product scope unless a concrete product requirement changes that decision.

## Verification and release gates

The v0.3.2 release workflow (`49113556855`) completed successfully. It covered six Linux/macOS/Windows × Node 22.18/24 product-verification jobs, the Node 24 documentation checks (including root and `/vjsRouter` base-path builds), Chromium/Firefox/WebKit browser E2E, production-dependency audits, and npm Trusted Publishing with provenance. Local package verification passed 114 product tests, type checks, example check/build, stress runs, package dry-run, and the production dependency audit. The live npm registry version record, `latest` dist-tag, Vercel deployment state, production alias, and rendered public guides were subsequently verified.

The docs workspace's full audit originally found vulnerable transitive `css-what` versions under the Astro/SVGO toolchain. `website/package.json` pins the patched `css-what@8.1.0` through npm overrides. In the v0.3.2 release workflow, the Node 24 docs check, root and `/vjsRouter` base-path verifications, and full website `npm audit` passed. The local website check could not run on the installed Node.js 22.22.3 because the Astro toolchain requires Node.js 22.23.4 or newer; do not describe that local check as passed. Reassess this override when upstream SVGO/css-select adopts the fixed range; do not remove it until the audit remains clean.

For future package releases, update `package.json`, `package-lock.json`, `CHANGELOG.md`, and any version-sensitive user docs together; run local gates; merge the PR to `main`; then publish a matching, non-draft GitHub Release so `.github/workflows/release.yml` can repeat cross-platform, docs, browser, and npm publication checks. Never publish unfinished framework experiments as supported CLI/runtime behavior.

## Remaining evidence-based follow-ups

- Add a reproducible CDN smoke test with response headers and browser evidence before making broader claims about the experimental browser runtime. The current manual demo report is not a provider compatibility guarantee.
- Continue the reliability roadmap in `engineering/library-quality-roadmap.md` one focused change at a time. Benchmark results in `docs/design/performance-benchmark.md` are scoped synthetic evidence, not general performance claims.
- Keep historical decisions, detailed contracts, benchmark data, and resource audits in their focused files rather than copying old test counts or deployment IDs into this living handoff.
