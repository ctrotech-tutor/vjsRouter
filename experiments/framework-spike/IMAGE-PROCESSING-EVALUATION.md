# Image processing and responsive variants: feasibility evaluation

**Status:** evaluation only; no image transformation feature or dependency has been added.

## Candidate story (hypothesis, not a confirmed product requirement)

A static article page imports one 1600×900 hero image but displays it at about 390 CSS pixels on common phones. The author wants a smaller file selected for the device's rendered width, with modern formats where supported and a usable source fallback, all available without browser JavaScript. This is a bounded responsive-image story—not a remote image service, CMS, arbitrary crop engine, or runtime optimizer.

## Current behavior and experiment

The app compiler already lets Vite resolve imported image/font assets to stable, content-hashed URLs, and rewrites CSS asset URLs/base paths. It does not resize, convert formats, generate `srcset`, or optimize remote URLs. The only raster sources currently in the checkout are under the separate `launch-kit/graphics/` directory; the app fixture uses an SVG. No image library is present in the project dependencies.

To test whether local build-time transforms can offer a meaningful per-request benefit, I used the existing 1600×900 `launch-kit/graphics/vjsrouter-article-cover.png` (78,608 bytes) as a representative source. I installed Sharp 0.35.6 into a temporary directory (no project manifest/lockfile change), on Node 22.22.3 Linux x64, and encoded 480-, 960-, and 1600-pixel-wide variants. These are byte-size experiments only; no perceptual or accessibility review was performed.

| Output set | Settings | Three-width total | Warmed median for three serial transforms |
|---|---|---:|---:|
| WebP | quality 78 | 58,566 B | 175 ms |
| AVIF | quality 65, effort 0 | 78,938 B | 177 ms |
| AVIF | quality 65, effort 2 | 49,858 B | 651 ms |
| AVIF | quality 65, effort 4 | 44,954 B | 3,918 ms |

The encoded AVIF total changes markedly with effort: the highest-effort setting saves only about 4.9 KB over effort 2 here, at roughly six times the transform time. This shows that optimizer settings need an explicit build-time budget. It does **not** establish visual quality, transfer savings for real content, representative site-wide build cost, or the best settings. AVIF and WebP bytes are not additive per browser request when emitted as ordered `<picture>` sources, but every generated derivative consumes build time and deployment storage; retain the original fallback and the full artifact set may be larger than the source.

Package metadata for the probe reports Sharp 0.35.6 as Apache-2.0 with Node `>=20.9.0`; it distributes optional platform/architecture-specific native packages and libvips builds. Only Linux x64 was exercised. Native install/build, package footprint, and generated-byte differences across all supported OS/Node/architecture CI jobs remain unverified. No production-host compatibility claim follows from this local probe.

## Minimal design if the story is confirmed

- Transform only explicit local raster imports at build time. Never fetch an arbitrary URL from the build or request path; remote fetching creates SSRF, credentials, redirect, and reproducibility risks.
- Make the first API explicit and narrow: author-controlled `sizes`, responsive widths, `alt`, and source fallback. Preserve intrinsic dimensions/aspect ratio to reduce layout shift. Do not silently rewrite all `<img>` elements or infer crops from layout.
- Generate content-hashed files into the normal staged build output and emit static `<picture>`/`srcset` markup. Browser format selection is native and works with JavaScript disabled. Keep the original or a documented fallback format available; generated files must participate in base-path rewriting, asset inventory, collision checks, and output rollback.
- Start with resize-only, no crop. Crop/focal-point APIs, animated formats, SVG rasterization, color-profile policy, blur placeholders, CDN URLs, and per-request optimization remain out of scope until separately justified.
- Treat duplicate source imports consistently; deduplicate identical source/width/format/settings transforms and ensure output names reflect both input bytes and transform settings.

A worthwhile first measurement gate is a representative page set (photographs, transparent graphics, text-heavy artwork, and a large source), with a visually reviewed quality floor, emitted-byte totals, transform wall time/peak memory, and browser tests that assert the chosen `srcset` candidate, MIME type, dimensions, fallback, direct URL delivery, and base-path correctness. The synthetic cover alone does not pass that gate.

## Threat model and bounds

Image decoders process complex attacker-controlled binary formats. If imported media can be supplied by contributors or CI inputs, validate an allowlist of raster formats, source-byte ceiling, width/height/pixel ceiling, and frame count before decode; cap parallel transforms and total build memory/time. Reject malformed/oversized files with source-path diagnostics and do not publish a partial output tree. Pin the decoder and native library. Consider decoder vulnerability response/upgrade cadence.

Do not transform SVG as a raster input in the first slice: SVG can contain scripts, external references, and resource-expensive constructs, and rasterization changes its semantics. Keep existing SVG asset behavior separate. Normalize EXIF orientation before sizing, preserve color fidelity deliberately (including ICC handling), and define whether privacy-sensitive metadata such as GPS is stripped. Never silently strip authorship/license notices needed for redistribution. Preserve originals and provide actionable diagnostics rather than mutating source files.

## Static, deployment, observability, and upgrades

Build-time derivatives keep the stable HTML CLI and static-only deployment model: output remains files, no image server or runtime dependency is required, and HTML remains useful without JavaScript. This does not imply that every host serves AVIF/WebP with correct MIME types; the prototype can only test emitted files and its own fixture server. No provider adapter or remote optimizer is covered.

Build diagnostics should summarize source count, derivative count, source/output bytes, skipped inputs, and transform duration; failures should identify the importing module and source asset without dumping media contents. Add resource ceilings and include transform time in build observability. Keep output staging transactional so a failed transform cannot replace the last good site.

Before adopting a native library, pin its JS and native/libvips versions and audit license/supply-chain/installed footprint. Define the supported Node/OS/architecture matrix; verify install and output behavior on each, including lockfile reproducibility. Upgrades need golden fixture coverage for dimensions, orientation, alpha, color profile, format, and bounds, plus visual review and size/time comparisons. Hashing transformed bytes may vary with encoder/library/platform updates, so make cache-busting and release diffs explicit rather than promising cross-platform byte identity without evidence.

## Decision

Image processing is plausible as a **build-time-only** feature, and this one-source experiment shows that responsive variants can be much smaller per selected request. It also shows material encoder-cost trade-offs and lacks visual quality, representative workload, cross-platform, and user-demand evidence. **Do not add a dependency or implementation yet.** Revisit only with a confirmed image-heavy user story and a representative asset set; then prototype the narrow imported-raster responsive-image path, measure visual quality/build cost/artifact size, and preserve all static-only and host-neutral boundaries.
