# Runtime resource and async ownership audit

Internal engineering inventory for the current Phase 8 reliability review. This describes implementation ownership, not a supported API. Update it when adding timers, streams, watchers, servers, or fire-and-forget work.

## Owned resources

| Resource / async operation | Owner | Normal completion or teardown | Failure containment / regression coverage |
| --- | --- | --- | --- |
| Build staging directory and output lock | One `buildSite` invocation | Staging cleanup and lock removal in nested `try/finally`; old-output promotion uses a recovery plan | Cleanup failures retain causes and recovery context; failure injection, abrupt-exit, overlapping-build, and retry tests |
| Public-asset input/output streams during a build | `copyPublicAssets` / `pipeline` | `pipeline` settles before fingerprint verification and staging cleanup | Stream errors reject the build; tests inject output-write failure and source removal/change |
| HTTP server listener and state subscription | `startDevServer` | Returned `Server.close()` ends SSE clients/unsubscribes before normal close; server `close` event also unsubscribes | Startup failure unsubscribes and preserves cause; listen failure and SSE-close tests |
| Ordinary HTTP request promise and active-request slot | HTTP request callback | Promise `finally` decrements `activeRequests` after handled request completion | Request rejection is logged and translated/destroys response; body/header/connection/active-transfer limits tested |
| Streamed development asset | `sendAsset` request handler | Open descriptor/stream lifecycle is completed by the handler; response close aborts transfer | Length guard rejects truncation; request handler catches read/stream failure; slow/disconnect/large-file tests |
| SSE response and heartbeat interval | One event client entry in `eventClients`/`eventHeartbeats` | Response `close` clears interval and removes both entries; server close clears/ends all | Write exceptions destroy response; active-stream cap and shutdown tests |
| Watch registrations | One `startSiteWatcher` instance | `close()` marks closed, cancels timers, closes each watcher, clears registrations | Setup/runtime failure reports and bounded retry; tests cover initial failure, runtime failure, directory replacement, disappearance/reappearance |
| Debounce, reconciliation, and retry timers | Same watcher instance | Timers are unref'ed; `close()` clears them; callbacks check `closed` | Refresh promise has a catch; reconciliation handles errors in `try/catch/finally`; retry chain catches and reschedules |
| In-flight watcher refresh/reconciliation | Same watcher instance | Work is not forcibly cancelled; closed checks prevent state publication or re-arming timers after awaited work returns | Subscriber/onUpdate callbacks isolated; watcher tests cover close during notification, burst convergence, invalid edits, silent-event reconciliation |
| Benchmark temporary tree and memory sampler | One benchmark process/scenario | `main()` removes temp root in `finally`; scenario `finally` clears sampler; dev server closes in `finally` | Top-level rejection sets nonzero exit; benchmark smoke test and manual default run |
| Lifecycle soak tree, watcher, server, and per-round HTTP sockets | One `scripts/soak.mjs` round | Each round closes HTTP client requests on response completion, closes server, then watcher in `finally`; outer `finally` removes temporary project | Validates page/asset responses, watcher update publication, built output, and selected active-resource counts returning to baseline; diagnostic only, not a leak proof |

## Fire-and-forget inventory

There are three intentional unawaited watcher operations and one request-dispatch chain:

- `void reconcileProject()` is scheduled by the reconciliation timer. It catches scan errors and always re-arms only while open.
- `void refresh().catch(...)` is scheduled by the debounce timer. It reports unexpected refresh rejection; refresh itself owns serialization and close guards.
- `void ensureDirectoryWatchers().then(...).catch(...)` is scheduled by the retry timer. It reports failures and retries with capped backoff.
- `void handleRequest(...).catch(...).finally(...)` runs each HTTP request independently. It contains request failures and releases the active-request count in `finally`.

The stress runner verifies that all seven intended tests actually ran and passed on each process invocation; test-title drift must not silently turn the command into a zero-test success. The handlers must remain terminal: adding code after an error callback that can reject can create an unhandled rejection. Timers and open watchers must remain reachable by the watcher owner for explicit cancellation/close. Server event-stream timers must remain paired with response lifecycle cleanup. Build cleanup errors must not replace the original failure without preserving it as a cause.

## Audit boundary and remaining checks

This is a source-level ownership inventory plus regression-test review; it does not prove every operating system delivers identical watcher events or that every kernel-level close completes instantly. The local Linux run cannot substitute for the Ubuntu/macOS/Windows × Node 22.18/24 CI matrix. The stress command repeats the highest-value existing race, shutdown, and recovery tests; it is not a soak test, resource profiler, or cross-platform claim. `npm run soak -- 100` is a separate same-process lifecycle exercise: it repeatedly starts a watcher and HTTP server, requests a page and asset, edits and observes a route, builds and verifies output, then closes resources and records selected handle counts/memory. The handle snapshot covers only known Node resource types and is diagnostic; memory is process-wide, allocator/GC behavior is uncontrolled, and neither report can prove absence of all leaks. Revisit cancellation semantics if watcher operations become externally awaitable or if close is changed to promise-based behavior.
