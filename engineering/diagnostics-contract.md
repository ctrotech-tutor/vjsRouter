# Internal diagnostics contract

**Status:** implementation contract, not a supported programmatic API
**Reviewed:** 2026-12-06

This document records how expected project/CLI/runtime failures are classified and presented. It is a consistency aid for maintainers and tests; it does not promise error-code compatibility to package consumers. The supported interface remains the CLI, generated site, and documented local development behavior. Do not add barrel exports or document `UserError` as a public library API as a side effect of this taxonomy.

## Error ownership and codes

| Code | Owning boundary | Intended meaning |
| --- | --- | --- |
| `USER_ERROR` | `UserError` fallback | Expected/user-facing error not yet assigned a narrower category; new call sites should prefer a specific code. |
| `INVALID_PROJECT_CONFIG` | `config.ts` | Malformed, unknown, or invalid configuration values and directory relationships. |
| `INVALID_PORT` | CLI | Invalid `PORT` environment value, rejected before starting a watcher. |
| `CLI_USAGE` | CLI | Unknown command or unexpected command argument. |
| `CLI_VERSION` | CLI | Package-version metadata cannot be read or validated. |
| `CLI_INIT` | CLI initializer | Starter template files cannot be loaded/written, the target is unsafe/non-empty, or dependency installation fails. |
| `DEV_SERVER_START_FAILED` | Dev HTTP startup | The HTTP server cannot bind/listen; retains the Node system cause/code. |
| `INVALID_ROUTE_PATH` | Route resolver | Malformed, cross-origin, or unsafe original request target/path. |
| `INVALID_PROJECT_TREE` | Discovery | Missing required root page, invalid route name, symlink, unsupported entry, or unsupported page filename. |
| `INVALID_HTML` | HTML parser/validator/rewriter | Incomplete documents, duplicate attributes, invalid page-level requirements, or overlapping source-location replacements that cannot be applied safely. |
| `LAYOUT_COMPOSITION` | Layout composition/rendering | Invalid slots/markers, conflicting metadata, or page/layout composition failure. |
| `CSS_PROCESSING` | CSS rewriting | CSS parser/rewriter failure for a configured base path. |
| `PROJECT_READ_FAILED` | Config, discovery, render, check/build, dev serving | A source/config/tree read or inspection failed for a reason other than a known source-snapshot change. Context identifies the source/path, role, and operation where available. |
| `BUILD_OUTPUT_CONFLICT` | Build validation | Unsafe output path, collision, or output target with an incompatible filesystem type. |
| `BUILD_LOCKED` | Build transaction | An exclusive output lock already exists; no automatic stale-lock decision is made. |
| `BUILD_RECOVERY` | Build recovery CLI | Recovery metadata is invalid/ambiguous, a selected action is unsafe, or explicit confirmation that no build is active is missing. |
| `BUILD_INPUT_CHANGED` | Build snapshot | A consumed/discovered input changed or vanished before the build could safely promote output. Existing output is preserved. |
| `BUILD_FAILED` | Build transaction | Staging, lock, promotion, rollback, or cleanup operation failed; context identifies the operation and recovery paths where relevant. |

Codes are machine-checkable test labels for internal boundaries. Context is a frozen shallow record of string values, not a serialized protocol. Causes must retain original filesystem/parser errors; when more than one cleanup operation fails, preserve all failures with `AggregateError` rather than replacing one with another.

## Presentation and information boundaries

- **CLI:** expected `UserError`s print a concise human message to stderr and exit nonzero. Help/version output stays on stdout. Internal code/context/cause objects are not printed as a machine-readable promise; unexpected errors retain their diagnostic stack.
- **Development watcher:** rejected expected updates retain the code and JSON context in local `state.error` and the CLI's local update log. This state is not sent in page content.
- **Development HTTP:** request-time source failures are logged locally with code/context/cause. Browser responses remain generic (`500` for request-time read/render failure, `503` while the watcher has rejected an update), preventing filesystem paths and internals from leaking to the browser.
- **Build:** source changes abort before promotion; promotion/cleanup failures state whether old or new output is active and provide recovery paths. Cleanup failures must not hide the primary failure.

## Boundary ownership rules

1. The config loader validates and resolves settings; route discovery owns the page/public tree contract; render owns reading and composing source documents; build owns snapshots/staging/promotion; the HTTP handler owns protocol status/body policy; the watcher owns refresh/retry lifecycle.
2. A boundary may add relevant operation context, but must not relabel an already-classified lower-level error without a deliberate policy. In particular, render passes through errors from the build's captured-source reader; final build validation preserves genuine `PROJECT_READ_FAILED` errors and classifies changed project trees as `BUILD_INPUT_CHANGED`.
3. A missing path has meaning based on operation: absent optional public root/config is allowed; missing required pages root is an actionable `INVALID_PROJECT_TREE`; a page/asset that disappears after discovery is `BUILD_INPUT_CHANGED`.
4. Keep browser-safe messages separate from local detailed diagnostics. Do not expose the internal taxonomy as a public API to solve a logging concern.

## Verification evidence and remaining gate

The product suite covers representative code/context/cause checks, CLI subprocess channels/exits, Windows-authored path behavior, injected read/write/promotion/cleanup failures, and dev-server non-leakage. The local gate is `npm test`, `npm run check:types`, `npm run check`, `npm run build`, `npm audit --omit=dev`, and `git diff --check`. These local Linux results do not replace the repository's Ubuntu/macOS/Windows × Node 22.18/24 CI matrix; review that matrix before claiming cross-platform completion.
