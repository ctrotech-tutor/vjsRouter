# vjsRouter library quality roadmap

**Status:** engineering plan; implementation is intentionally staged  
**Last reviewed:** 2026-12-06  
**Scope:** the behavior, correctness, safety, portability, and maintainability of the vjsRouter tool itself.

This roadmap is about making the library dependable—not publishing it, choosing distribution policy, or deploying a site. It treats vjsRouter as a static-first HTML tool: given a project tree and a request path, it should make a clear, deterministic decision; the dev server and static build should agree; failures should preserve user data and explain what to fix.

“Best” is not a promise to support every web feature or filesystem. It means the supported contract is explicit, tested on the declared platforms, safe by default, and honest about its boundaries. Prefer a small reliable surface over a large, surprising one.

## Quality contract

A mature implementation should meet all of these standards:

1. **One source of truth.** Route discovery, URL normalization, asset naming, and base-path behavior have one shared contract. Dev and build do not independently reinterpret paths.
2. **Determinism.** The same valid input tree and config produce the same manifest and output bytes. Ordering does not depend on filesystem enumeration order, locale, or timing.
3. **No unsafe path interpretation.** URL paths never become filesystem paths without validated mapping. Encoded traversal, separator confusion, symlinks, output collisions, and path normalization are tested explicitly.
4. **Failure is non-destructive.** A failed check/build/update does not silently publish a partial result, corrupt the previous build, hang a response, or stop future watcher updates.
5. **Useful errors.** Expected project mistakes are concise, identify the setting/file/path, and state a correction. Unexpected internal errors retain causes and are not silently converted into success.
6. **Cross-platform behavior.** Windows, macOS, and Linux semantics are tested for every promised path, watcher, and output behavior; filesystem-dependent limitations are documented rather than guessed.
7. **Bounded resources.** Large sites, assets, malformed input, slow clients, and event bursts do not cause uncontrolled CPU, memory, file-descriptor, or timer growth.
8. **Evidence before optimization.** Optimize a measured bottleneck with a before/after workload. Do not make performance claims from a single synthetic run.
9. **Small public contract.** Keep implementation modules internal unless a stable programmatic API is deliberately designed. Avoid compatibility burden from accidental exports.
10. **Controlled scope expansion.** The current HTML CLI remains a supported workflow. Dynamic routes, application modules, client hydration, and server rendering are now explored as a staged framework evolution in [`framework-evolution-plan.md`](framework-evolution-plan.md); they are not authorization for ad hoc feature growth. New capabilities require the plan's architecture, static-generation, safety, and release gates.

## Starting point

The current implementation already has a substantial vertical slice: a shared route/asset manifest; strict config validation; route and output collision checks; HTML layout composition; HTML/CSS root-URL rewriting for a documented set of contexts; staged static builds; a local HTTP server; a filesystem watcher with SSE reload; and cross-platform CI on Node.js 22.18 and 24.x.

The latest verified baseline is 117 Node tests (`npm test`) and TypeScript checking; the previous verification also included example-site check/build and a production dependency audit. Recent regression fixes validate the original HTTP request target before URL parser normalization, prevent throwing watcher observers from wedging future refreshes, verify burst convergence/close behavior/directory rebinding, and stream ordinary development-server assets with a stable open file handle. These are good foundations, not proof that every edge case is solved.

Phase 0 has begun: the first executable request-path matrix is recorded in [`path-contract-matrix.md`](path-contract-matrix.md), with table-driven normalization/resolution cases mirrored in the product tests. It is an initial route/asset boundary inventory, not yet a complete inventory of filesystem, build, watcher, or HTTP lifecycle behavior.

Phase 2 has progressed from output transaction ownership to optimistic source-snapshot validation and explicit recovery. Page/layout/not-found inputs are captured once for rendering, large public assets are streamed into staging while hashing, and the discovered manifest plus consumed file identities/content digests are checked again before promotion. A changed project aborts while preserving prior output. This is not an OS-wide atomic snapshot and cannot coordinate unrelated writers after final verification.

Builds targeting the same output use an exclusive sibling lock. Before promotion, the lock records its staging/backup/output paths and whether an old output existed. Promotion uses two renames rather than an atomic directory exchange, so the output path can be temporarily absent. Existing subprocess tests terminate the CLI immediately after the backup rename and after promotion to validate stale-lock behavior. The new `vjsrouter recover` command inspects recorded paths without inferring staleness from PID liveness. After the operator confirms no build is active, `--restore-previous` restores a recorded backup only when the output path is missing; `--keep-current` archives lock metadata only when the current output exists. Both actions preserve staging and backup trees. Tests verify these actions and recovery of a missing previous output. Malformed or ambiguous states remain manual; interruption at other phases, power-loss durability, and native Windows/macOS rename behavior still need coverage.

Phase 3 has started with watcher lifecycle guards, directory identity tracking, and recovery tests: refreshes that finish after close do not publish state or recreate watchers; configured directories replaced at the same path are rebound by identity; nested create/atomic-rename/change/delete bursts converge to the final tree; and an invalid layout edit repaired within the debounce window publishes only the final valid state. Synchronous watcher setup failures and runtime watcher errors now surface through `onError`, retry with bounded exponential backoff (250 ms to 30 seconds), and reconcile after successful re-registration; subprocess tests cover startup failure recovery and a root-watcher error followed by config change; filesystem integration also covers a configured public directory disappearing and reappearing. A 10-second metadata reconciliation scan now catches ordinary file/config changes even if native events are silently dropped; edits that preserve all sampled metadata can still evade detection. Windows/macOS behavior and cancellation during every asynchronous phase still need direct investigation.

Phase 4 has started with the current protocol contract recorded in [`../docs/design/dev-server-contract.md`](../docs/design/dev-server-contract.md), and by streaming ordinary dev-server assets from one opened file handle instead of buffering each full file. `HEAD` reports the opened file's length without streaming its bytes; transformed non-root CSS remains buffered because URL rewriting needs the full stylesheet. A length-checking transform aborts the response if a streamed file shrinks before transfer completes. Request targets are capped at 8 KiB, parser header/request-line data at 16 KiB, active ordinary handlers/transfers at 64, SSE clients at 64, and accepted TCP connections at 256. Header/request/keep-alive timeouts are explicitly set to 15/30/5 seconds. Overload responses use `503 Retry-After: 1` for ordinary requests and `503 Retry-After: 5` for SSE; excess TCP connections are dropped before HTTP. Request bodies are not accepted. Explicit server close ends active event streams before waiting for connection shutdown. Same-size in-place edits during transfer are not an atomic snapshot; client-disconnect, large-file, resource-limit, TCP-ceiling, and active-SSE shutdown coverage is local and still needs the supported CI matrix.

Phase 6 follows the internal [`diagnostics-contract.md`](diagnostics-contract.md) ownership map and has started with subprocess-level CLI contract tests for help/version, usage failures, malformed config, invalid HTML/build failures, invalid `PORT` values, and Windows drive/UNC path rejection exercised on every host. A cross-platform configuration integration test now uses Windows-authored backslash separators through `check`, `build`, and live watcher reconfiguration, confirming all consumers resolve the same directories. Expected user errors now carry an internal stable code and immutable string context across config, CLI usage/port, route-path, project-tree, HTML/layout, CSS, and build-snapshot/lock/output-conflict paths. Context identifies the relevant setting, path, role, operation, or conflict; tests assert representative codes and contexts, including retained parse causes. Direct HTML validation/composition errors and build promotion/cleanup errors now receive their own classifications as well. `PORT` is validated before watcher startup. Filesystem failures while loading config, validating configured directories, scanning page/public trees, or rendering page/layout/not-found sources are distinguished from malformed configuration and composition errors, with original causes and failing paths retained. The render boundary also preserves errors already classified by the build snapshot reader; if a discovered page or public asset vanishes before capture, the build now aborts as `BUILD_INPUT_CHANGED` rather than disguising it as an ordinary read failure; prior output and lock cleanup are asserted in both cases. Staged HTML, transformed CSS, and streamed asset write failures also report `BUILD_FAILED` with operation/path context and retain the original cause; public-asset stat, transformed-read, and stream-read failures report `PROJECT_READ_FAILED`, while missing inputs remain `BUILD_INPUT_CHANGED`. Failure injection confirms prior output survives and locks are released. Output-parent/staging setup, lock creation/owner-metadata, and current-output inspection/backup-rename failures now use `BUILD_FAILED`; backup-rename diagnostics confirm the existing output was not replaced. If incomplete-lock cleanup also fails, both causes are retained in an `AggregateError` and the remaining lock path is reported for manual cleanup. Dev-server listen failures now have their own structured code/context while retaining the OS cause, with subprocess coverage for occupied-port errors and concise stderr. Runtime page/public-asset read failures log structured code, source/operation context, and a concise cause while preserving generic 500 responses; watcher-rejected updates now retain expected `UserError` code/context in local state and CLI logs while the HTTP 503 page remains generic. Tests cover regular assets, transformed CSS, malformed pages, invalid config recovery, and ensure diagnostics are not leaked to the browser or raw stacks printed for expected errors. Build page capture and non-root CSS validation classify permission/read failures as `PROJECT_READ_FAILED`; final manifest verification preserves genuine project-tree read failures rather than misreporting them as project changes. Diagnostics now cover the primary CLI, HTTP, discovery, render, build snapshot, staging, and promotion boundaries. Captured page/asset fingerprint verification maps permission failures to `PROJECT_READ_FAILED` while missing/changed inputs stay `BUILD_INPUT_CHANGED`; check-time CSS reads are also classified. Failure injection walks nested render + staging cleanup + lock cleanup failures and lock cleanup after successful promotion, proving causes/recovery paths survive and documenting whether old or new output is active. Phase 6's remaining work is the cross-platform review and any concrete gaps it finds, not broad feature expansion. The CLI still presents message-only diagnostics, and the getting-started guide gives recovery examples without exposing the internal taxonomy as an accidental public interface.

Phase 5 has started by adding escape-aware root-relative detection for CSS URL values and escaped/case-insensitive `url()` function identifiers. Simple and hexadecimal CSS escapes are decoded to identify root-relative references, while relative/external values keep their original source spelling; escaped-newline forms are deliberately outside the rewrite subset. Existing CSS behavior and source-preservation fixtures remain in place, with a seeded 96-case valid-syntax corpus checking deterministic rewriting, idempotence, and byte identity at the root base path, plus a 64-case generated `srcset` corpus checking candidate order, embedded data-URL commas, unsupported contexts, and HTML idempotence. Layout composition now traverses inert `<template>` content when validating slot and unknown-marker comments, rejects hidden or duplicate layout slots, and leaves page-authored marker-like comments intact; repeated composition is checked for byte determinism. CSS rewriting now validates unquoted `url()` token shape before prefixing: malformed raw whitespace, comment-like content, and unsafe unquoted parentheses stay unchanged, while valid escaped spaces are rewritten to URL-safe percent escapes. Regressions cover quoted/unquoted edge cases, commas, idempotence, and preservation. The `srcset` table now includes tab-separated candidates, leading empty candidates, repeated trailing commas, data-URL commas, invalid descriptors, balanced descriptor parentheses, ambiguous comma-adjacent URLs, and an unmatched-parenthesis case where the scanner deliberately does not guess a later candidate boundary. Layout parsing now pins a narrow HTML5 recovery contract: optional list-item ends and block-triggered paragraph closure normalize deterministically, while duplicate attributes are rejected with line/column context to avoid parse5 silently discarding values. This does not claim exhaustive malformed-document repair. Byte-for-byte golden fixture pairs now cover a representative storefront page and stylesheet across HTML attributes, `srcset`/`imagesrcset`, style blocks/attributes, SVG, templates, script/text exclusions, imports, nested functions, query/fragment URLs, and CSS escapes. The fixtures are purpose-built rather than an externally sourced real-world corpus. These are bounded deterministic corpora, not general fuzzing; escaped URL parsing and candidate recovery still need a broader browser-semantics corpus before the phase is mature.

Some important risks are already visible in the implementation and should guide—not predetermine—the phases below:

- Route resolution currently scans the route array for each request; output-collision detection also compares many output pairs. Measure both at larger route counts before choosing indexes or algorithms.
- The build now validates the discovered manifest and consumed file fingerprints before promotion, but it cannot prevent unrelated external writers changing inputs after final verification; source/output races and hostile concurrent filesystem mutation remain outside its guarantee.
- Output replacement now uses a sibling staging directory, backup rename, and exclusive per-output build lock. Overlapping vjsRouter builds fail closed, and promotion/rollback/backup-cleanup errors retain recoverable paths. Configured output paths that are symlinks or files are rejected without damaging the target, and a subsequent valid build recovers cleanly. Child-process fault injection now exercises backup-rename failure, promotion failure with and without an existing output, successful rollback, rollback failure with the exact recovery path, and backup-cleanup failure; tests verify old/new output state, staging/lock cleanup, and retry or manual recovery. These injected `EIO` cases validate application error handling, not actual filesystem fault behavior. Subprocess tests now cover termination after the old-output backup move and after new-output promotion, with a subsequent invocation refusing the stale lock and exposing recovery paths. Process termination at other build phases, power-loss durability, permission errors, and native Windows/macOS rename semantics still need explicit coverage.
- The watcher depends on filesystem notifications. Callback failure isolation, burst convergence, configured-directory replacement, and bounded re-registration after reported setup/runtime errors are covered. A metadata reconciliation scan now detects ordinary silent event loss, but it does not hash public file contents and cannot detect changes that preserve its path/type/identity/size/timestamp signature. Shutdown during each asynchronous refresh phase and native cross-platform recovery still need systematic tests.
- Ordinary dev-server assets now stream with backpressure; non-root CSS still buffers for rewriting, and the MIME table remains hand-maintained. Request targets, active ordinary handlers/transfers, SSE streams, and accepted TCP sockets are capped; the OS listen backlog remains external to the application, and same-size in-place edits during transfer remain a non-snapshot boundary.
- CSS URL rewriting now decodes a tested subset of CSS escapes, but malformed escaped URL tokens, URL equivalence versus browsers, and broader `srcset` grammar remain conformance boundaries; expand behavior only with fixtures that establish intended semantics.

Do not turn this risk list into a large refactor in one PR. Each phase below should land as independently reviewable, tested work.

## Phased plan

### Phase 0 — Freeze the observable contracts and establish adversarial fixtures

**Purpose:** Make future fixes precise. Before changing behavior, write down what the current product promises and what it deliberately does not.

**Work**
- Create a behavior matrix for route URLs, aliases, percent escapes, encoded separators, dot segments, query strings, trailing slashes, `index.html`, base paths, assets, and reserved dev endpoints.
- Define the boundary between URL paths (encoded strings), decoded route segments, manifest paths, and operating-system paths. State where decoding happens and ensure it happens once.
- Inventory every operation that reads project files, follows paths, writes generated files, sends a response, or owns a timer/watcher.
- Record supported runtime/platform combinations and keep notification-dependent behaviors distinct from guaranteed behavior.
- Keep regression cases as small fixtures; avoid tests coupled to private implementation details.

**Exit gate**
- Every externally observable behavior touched in later phases has a test or an explicit “not supported” statement.
- Existing tests pass unchanged before feature work; benchmark baseline includes runtime, OS, workload, and reproducible commands.

### Phase 1 — Unify path interpretation and route/asset resolution

**Priority:** P0. Path disagreement is a correctness and security defect.

**Work**
- Use one validated request-target representation for pages, assets, and internal dev endpoints. Keep raw target, canonical pathname, query, and (where meaningful) fragment distinct.
- Define canonical redirects exactly: which aliases redirect, which status is used, whether query is preserved, and how malformed or ambiguous paths fail.
- Verify percent-decoding, Unicode encoding, encoded slash/backslash/control characters, dot segments (including encoded and mixed-case escapes), duplicate separators, and parser normalization across every request class.
- Preserve the different shape of page paths (usually trailing slash) and asset paths (file path; no implicit slash redirect) without creating separate unsafe parsers.
- Ensure base-path matching respects segment boundaries (`/docs/` must not match `/docs-old/`) and that public assets cannot shadow reserved dev endpoints.
- Add table-driven unit tests and raw HTTP integration tests; high-level `fetch()` alone is insufficient for request targets that client URL constructors normalize before sending.

**Exit gate**
- Every adversarial request is rejected or mapped to exactly one documented target. Dev server pages, assets, redirects, and internal endpoints agree with pure route resolution.
- Tests cover both root and non-root `basePath`, GET and HEAD where applicable, and valid assets containing encoded/non-ASCII URL characters.

### Phase 2 — Make filesystem boundaries and build transactions explicit

**Priority:** P0. A build must never write outside its output and should not lose a known-good site on a failed build.

**Work**
- Document the threat model: accidental symlinks/races in a local project versus a hostile process concurrently modifying the project. Do not claim race-free security unless the implementation actually provides it on all supported operating systems.
- Centralize safe project-relative path resolution. Test path traversal, path separator variants, drive/UNC forms, symlinked roots/components, dangling links, special filesystem entries, and case/Unicode collisions on the platforms that support them.
- Recheck or safely open inputs when consuming them after discovery. On platforms where no-follow or directory-handle techniques differ, use a conservative, tested fallback and state its limits.
- Specify build snapshot semantics: either build from a consistent captured input snapshot, or detect input changes and fail with a clear retry message. Avoid mixed generations of pages/assets.
- Harden staging/commit: staging must be on the same filesystem as output; old output survives all ordinary failures; rollback errors retain both causes and recoverable backup paths; cleanup never removes the only good copy.
- Define concurrent-build behavior for the same output directory (serialize, fail clearly, or prove safe). Test two simultaneous builds rather than relying on timing assumptions.
- Add fault-injection coverage for read/write/rename/permission failures and failures during backup, promotion, rollback, and cleanup.

**Exit gate**
- No failure-injection test leaves partial output in place or destroys the last known-good output.
- Containment and symlink tests pass on Linux, macOS, and Windows; platform-specific inability to test a case is recorded explicitly.
- Concurrent builds have deterministic, documented outcomes.

### Phase 3 — Make the development watcher recoverable under real edit patterns

**Priority:** P0. File watching is inherently platform/filesystem dependent; robustness requires recovery behavior, not just a happy-path watcher.

**Work**
- Specify behavior for create, change, delete, rename, atomic-save, directory replacement, config replacement, and bursts of changes. A successful update must eventually reflect the latest valid tree, not necessarily every intermediate editor save.
- Keep refreshes serialized and coalesced; ensure `refreshRunning`, retry state, timers, and watchers are reset on every exit path.
- Test events arriving while discovery/check is in progress, invalid then quickly repaired edits, close during an active refresh, directories disappearing/reappearing, and watcher errors.
- Report synchronous watcher-registration failures and asynchronous watcher errors, retry with bounded exponential backoff, and reconcile after a successful rebind. A bounded metadata scan runs every 10 seconds by default (configurable from 1 to 60 seconds) to recover from ordinary silent event loss; it avoids hashing asset contents and therefore does not promise detection of metadata-preserving edits. Record the scan cost and revisit the interval if representative large-site measurements show unacceptable overhead.
- Bound and clean up SSE clients and heartbeat timers. Handle client disconnects, server close, write failures, and repeated reload events without leaks or unbounded queued work.
- Keep user callbacks isolated, report their failures, and prove one observer cannot block others or stop future updates.

**Exit gate**
- Stress tests that generate rapid create/change/rename bursts end with state equal to the final on-disk tree.
- No unhandled rejection, stuck refresh flag, dangling timer, or leaked watcher remains after close/error paths.
- Windows, macOS, and Linux tests verify recovery, while docs accurately describe any remaining filesystem limitations.

### Phase 4 — Define and harden the local HTTP server contract

**Priority:** P1, with request-path safety required by Phase 1.

**Work**
- Specify status, headers, redirect, and body behavior for GET, HEAD, unsupported methods, malformed request targets, missing routes/assets, invalid project updates, and render failures.
- Ensure HEAD matches GET status and relevant headers while sending no body; define the intentional exception for the SSE endpoint.
- Review MIME coverage for common static assets and keep `X-Content-Type-Options: nosniff`. Avoid relying on the dev server to hide missing production-host behavior.
- Decide whether large assets should stream rather than be buffered. If streaming, handle aborted clients, file changes during transfer, backpressure, and content length correctly; otherwise document/test an explicit practical bound.
- Define limits for request-target length, concurrent SSE clients, and other untrusted input where an unbounded value can consume resources. Limits should be high enough for normal static sites and fail with deliberate responses.
- Test server close while requests and SSE streams are active, malformed HTTP/client errors, and error paths that happen after headers are sent.
- Keep the default bind behavior safe for local development; make any broader binding explicit rather than silently exposing a dev server to the network.

**Exit gate**
- An HTTP contract table has integration coverage; no accepted request path can escape the manifest or map inconsistently to disk.
- Stress/abort tests show bounded memory and clean shutdown for the chosen asset-serving strategy.

### Phase 5 — Make HTML composition and URL rewriting standards-bounded and predictable

**Priority:** P1. The goal is a tested subset of browser semantics, not a general-purpose HTML/CSS compiler.

**Work**
- Maintain an explicit list of rewritten HTML URL attributes and contexts, with deliberate exclusions such as scripts, `srcdoc`, arbitrary text, and meta refresh. Add new contexts only with a use case and fixture.
- Expand CSS cases around escaped URL tokens, quoting, comments, nested functions, `@import`, malformed declarations, and URLs with query/fragment components. Verify with known browser/standards semantics before changing output.
- Test `srcset` and `imagesrcset` according to candidate grammar, including data URLs containing commas, descriptors, whitespace, and malformed candidate recovery. Preserve unmodified source text whenever possible.
- Specify layout behavior for doctype, duplicate/missing slots, slots in unexpected parsing contexts (including templates), metadata conflicts, language/title precedence, comments, scripts, SVG, Unicode, and parser repair of malformed HTML.
- Preserve byte-for-byte output when no transform is required. For transformed output, document what formatting may change and keep serialization deterministic.
- Add a small corpus of real-world HTML/CSS fixtures and seeded property/fuzz tests that assert safety invariants (no thrown raw parser errors, no overlapping source replacements, no accidental edits outside supported contexts).

**Exit gate**
- Every supported transformation has positive and negative fixtures; escaped/unusual syntax is either correctly handled or explicitly rejected/preserved.
- Repeated composition/build of identical input yields byte-identical output.

### Phase 6 — Improve diagnostics and internal architecture without growing the public API accidentally

**Priority:** P1.

**Work**
- Classify expected user/config errors separately from internal failures. Give expected errors stable internal codes and structured context (setting, source path, route, operation) while keeping human text concise and actionable.
- Preserve original causes. Do not turn unexpected filesystem/parser failures into generic “invalid project” messages that hide diagnosis.
- Test CLI behavior as a subprocess: exit codes, stdout/stderr separation, help/version handling, invalid environment values, and representative config/build failures on Windows paths as well as POSIX paths.
- Review module boundaries around config, route/path policy, render/transforms, build transactions, dev HTTP, and watcher lifecycle. Refactor only when tests expose an unclear ownership boundary.
- Decide deliberately whether a programmatic API is needed. Until then, do not add barrel exports or promise internal module stability.
- Keep user-facing docs synchronized with actual behavior and include diagnostic examples for the most common failures.

**Exit gate**
- Common mistakes yield stable, actionable messages and nonzero exits; internal failures retain a useful cause and do not print success.
- No accidental public API or broad refactor is introduced as a side effect.

### Phase 7 — Measure scalability, then optimize the proven hot paths

**Status:** An expanded benchmark contrasts root/non-root CSS rewriting and layout/no-layout sites, measuring discovery/check/build, last/missing route lookup, sequential requests, and sampled memory. One 1,000-route/200-asset baseline and two independent 7-iteration repeats are recorded in [`../docs/design/performance-benchmark.md`](../docs/design/performance-benchmark.md). Those broad timings support no end-to-end claim. A separate 5,002-output-path profile did identify the collision checker’s quadratic descendant scan; replacing it with a case-folded prefix index reduced isolated median time from 97.19 ms to 6.29 ms across seven runs (same synthetic paths, two warm-ups). Regression coverage preserves duplicate, ancestor/descendant, and case-insensitive conflict behavior. A direct HTML rewrite test also found repeated whole-string copies: with 5,000/10,000 URL attributes, assembly medians fell from 609/2,030 ms to 26/53.5 ms across five runs after switching to ordered span assembly; exact-byte regression coverage includes 5,000 attributes. These are scoped synthetic results, not end-to-end speedup claims; larger controlled profiling remains necessary for further optimizations.

**Priority:** P2 until representative measurements show a user-facing bottleneck.

**Work**
- Extend the benchmark to include worst-case route lookup (last/missing route, not only an early route), large route counts, more assets, non-root base paths, CSS transformation, and pages with/without layouts.
- Add warm-up and enough repetitions to report stable distributions; record environment, workload, p50/p95/max, and peak or sampled memory rather than only endpoint snapshots.
- Measure discovery, check, build, URL lookup, transformation, and dev request handling separately. Keep generated workloads disposable.
- If lookup dominates, consider a deterministic route/asset index in the manifest. If collision detection dominates, use an algorithm with documented case-folding semantics. If asset buffering dominates, implement streaming. Make only one measured change at a time and compare before/after on the same machine/runtime.
- Set performance budgets only after representative workloads and acceptable latency/resource targets are agreed. Keep CI thresholds broad and resistant to noisy runners; never replace correctness tests with benchmarks.

**Exit gate**
- Every optimization has a reproducible baseline, improved measured result, unchanged correctness suite, and an explicit memory/complexity tradeoff.

### Phase 8 — Consolidated reliability gate and maintainable operating standard

**Status:** source-level resource ownership audit is recorded in [`runtime-resource-ownership.md`](runtime-resource-ownership.md). Added `npm run stress` to repeat seven existing transaction/build concurrency, TCP/SSE shutdown, watcher retry/reconnect, and burst/close regression cases in separate Node test processes; each pass validates the TAP test/pass/fail counts so a renamed or unmatched test cannot silently yield a green zero-test run. The default three-pass Linux run passed all 21 executions; an extended ten-pass run then passed all 70 executions in ten fresh Node processes. The full 98-test suite also passed with `--unhandled-rejections=strict --trace-warnings` and emitted no warnings. Added a distinct `npm run soak` diagnostic that reuses one synthetic site for repeated watcher/server start-close cycles, page/asset requests, edits, and builds. A parser/input-boundary review found recursive parse5 tree visitors that overflowed at 12,000 nested elements; HTML visitors and CSS value walking/serialization now use iterative worklists, with regression coverage at 12,000 levels for HTML URL rewriting, template contents, layout composition, CSS declaration values, and `@import` values. Remaining file/tree-size limits are explicitly documented as unbounded pending real workload requirements. A 100-round Linux run completed with all 100 after-round snapshots showing selected FS watcher/TCP handles back at the zero baseline; the latest run observed 76.5 MiB RSS peak and after-soak (baseline about 65 MiB; process-wide and GC-dependent). This is not a formal leak proof or cross-platform verification; run the supported CI matrix for the combined active changes before calling the cumulative gate complete.

**Work**
- Run the complete supported OS/Node matrix for the combined behavior, including deterministic builds, path adversarial tests, failure injection, watcher recovery, and server lifecycle.
- Repeat selected race/stress tests enough times to detect flakiness without making the normal test suite slow; provide a separate stress command for longer soak runs.
- Audit all asynchronous fire-and-forget paths for rejection handling and all resources for owner/cleanup paths.
- Review third-party parser/runtime usage for bounded inputs and expected error surfaces; do not swap parsers without comparative fixtures.
- Verify docs state the exact contracts and known limitations. Distinguish local emulation from real host/provider behavior; provider verification is not a library correctness substitute.

**Exit gate**
- All deterministic checks pass on all supported matrix jobs; stress results show no lost final updates, corrupted output, unhandled rejection, or resource leak.
- Remaining limitations are written down as deliberate boundaries or tracked as specific follow-up work, not left as vague “known issues.”

## Cross-phase rules of engagement

- One focused PR per behavioral concern. Add the regression test with the fix, not in a later cleanup.
- Start with the smallest failing example; do not generalize a one-off bug into a new framework or public API.
- Run local tests, types, project check, build, dependency audit, and diff checks for code changes. Wait for the full cross-platform CI/security matrix before merging.
- For filesystem, path, and HTTP changes, review both the positive path and the failure/cleanup path.
- Keep output and diagnostics deterministic. Avoid locale-sensitive sorting or platform-specific assumptions unless intentionally specified.
- Do not claim cross-platform or standards conformance beyond what tests demonstrate.
- Do not mix this roadmap’s implementation work with package publication, release policy, Vercel deployment, or production promotion.

## Suggested execution order

1. Phase 0 contract/fixture inventory (small, prerequisite work).
2. Phase 1 path and route consistency (security/correctness foundation).
3. Phase 2 build filesystem transaction and snapshot guarantees.
4. Phase 3 watcher recovery and lifecycle.
5. Phase 4 HTTP server resource and protocol behavior.
6. Phase 5 HTML/CSS transform boundaries.
7. Phase 6 diagnostics and internal boundaries, alongside each prior phase where directly relevant.
8. Phase 7 only after a real measured hotspot is clear.
9. Phase 8 as a cumulative gate, not a single final cleanup.

This is intentionally a sequence of evidence-driven work, not a claim that every phase must introduce code. If a phase’s investigation shows the current behavior already meets its exit gate, record the evidence and move on; do not add complexity just to make the roadmap look busy.
