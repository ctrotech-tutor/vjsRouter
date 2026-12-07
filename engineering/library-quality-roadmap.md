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
10. **No scope drift.** Dynamic routes, client-side navigation, server rendering, plugins, and framework integration remain out of scope until there is a concrete product requirement and a static-generation story.

## Starting point

The current implementation already has a substantial vertical slice: a shared route/asset manifest; strict config validation; route and output collision checks; HTML layout composition; HTML/CSS root-URL rewriting for a documented set of contexts; staged static builds; a local HTTP server; a filesystem watcher with SSE reload; and cross-platform CI on Node.js 22.18 and 24.x.

The latest verified baseline is 34 Node tests, type checking, example-site check/build, and a production dependency audit. Recent regression fixes validate the original HTTP request target before URL parser normalization and prevent throwing watcher observers from wedging future refreshes. These are good foundations, not proof that every edge case is solved.

Phase 0 has begun: the first executable request-path matrix is recorded in [`path-contract-matrix.md`](path-contract-matrix.md), with table-driven normalization/resolution cases mirrored in the product tests. It is an initial route/asset boundary inventory, not yet a complete inventory of filesystem, build, watcher, or HTTP lifecycle behavior.

Phase 2 has started with output transaction ownership: builds targeting the same output now acquire an exclusive sibling lock, fail closed on overlap, release the lock after ordinary success/failure, preserve the previous output on a failed render, and report rollback/backup cleanup failures with recoverable paths. This does not yet provide a consistent source snapshot or protection from unrelated external writers; a process crash can leave a lock that requires manual removal after confirming no build is active.

Some important risks are already visible in the implementation and should guide—not predetermine—the phases below:

- Route resolution currently scans the route array for each request; output-collision detection also compares many output pairs. Measure both at larger route counts before choosing indexes or algorithms.
- The build discovers paths and then reads them later. A project can change during a build, and filesystem checks followed by reads/writes can have race windows. Define the required consistency and symlink threat model before hardening this.
- Output replacement now uses a sibling staging directory, backup rename, and exclusive per-output build lock. Overlapping vjsRouter builds fail closed, and promotion/rollback/backup-cleanup errors retain recoverable paths. Abrupt process termination (including stale lock recovery), permission errors, and Windows rename behavior still need explicit coverage.
- The watcher depends on filesystem notifications. Callback failure isolation is improved, but dropped/coalesced events, atomic-save patterns, directory replacement, unavailable watchers, and shutdown during refresh need systematic tests.
- The dev server currently reads assets fully into memory and has a hand-maintained MIME table. Decide which asset sizes and response behaviors the local server must support before changing it.
- CSS URL rewriting uses standards-aware parsers, but CSS escapes and browser URL equivalence are a likely conformance boundary. Expand behavior only with fixtures that establish intended semantics.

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
- Decide a recovery policy when `fs.watch` is unavailable or drops events. Options include a bounded reconciliation/polling fallback or a clearly surfaced “watching degraded” state; choose based on measured platform behavior rather than silently promising reliable notifications.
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
