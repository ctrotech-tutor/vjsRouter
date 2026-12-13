# Development server contract

This document records the current local development-server behavior. The server is a development aid, not a production host or a complete HTTP implementation.

## Request limits and methods

- Only bodyless `GET` and `HEAD` are accepted for ordinary pages and assets. Other methods return `405` with `Allow: GET, HEAD` and close the connection; a `GET` or `HEAD` carrying a body is rejected with `400` and the connection is closed, so request bodies are never consumed or buffered by application handlers.
- The original request target is limited to 8 KiB measured as UTF-8 bytes, before path normalization. An oversized target returns `414` with a short text body; an absent or malformed target returns `400`.
- The HTTP parser accepts at most 16 KiB of header/request-line data; oversized headers are rejected with `431` before application routing. The server allows 15 seconds to complete headers, 30 seconds to receive a complete request, and 5 seconds of idle keep-alive time.
- At most 64 ordinary request handlers/transfers may be active at once (long-lived SSE streams have a separate limit). Additional requests receive `503` with `Retry-After: 1`. The limit bounds active application work and streamed responses.
- At most 256 TCP connections are accepted at once. Connections above that ceiling are dropped without an HTTP response; this is a transport-level guard, not an application overload response.
- Page aliases use the route resolver's canonical redirect (currently `308`) and preserve the query string. Missing pages return `404` using the configured not-found page where available.
- `HEAD` uses the corresponding page/asset status and headers but sends no body. The development event stream is intentionally GET-only; `HEAD` returns `405` with `Allow: GET`.

## Pages and assets

- Valid pages and assets are resolved through the discovered site manifest; request paths are not directly mapped to arbitrary filesystem paths. Before reading a discovered source, the server rechecks each source-path component and opens only a regular file; symlinked directories/files introduced after discovery are rejected rather than followed.
- Asset responses include `X-Content-Type-Options: nosniff`. Ordinary assets stream from the verified opened file handle with backpressure. For these files, `HEAD` uses the opened handle's file size without reading the body.
- Non-root-base CSS is rewritten before serving and remains buffered so the URL transformation can determine the output bytes and `Content-Length`.
- A missing/unreadable asset before headers are sent returns `500`. A stream failure or length mismatch after headers are sent aborts the response rather than attempting to send a second status.
- An invalid project update returns `503` for ordinary page and asset requests until the project validates again. The development client and event stream remain available so the browser can recover. Expected `UserError`s retain their code and JSON context in the watcher's local `state.error`/CLI log; the generic browser page does not include diagnostic details.
- If a file becomes unreadable after manifest discovery, the affected page/asset request returns `500` (or aborts if response headers are already sent). The development-server console records a concise diagnostic code, human message, structured source/operation context, and summarized cause; it does not expose filesystem details in the HTTP response. Unclassified request failures retain their error object for debugging.

## Development client and event stream

- The development client endpoint returns JavaScript that connects to the same-origin event endpoint and reloads on a version update.
- The event endpoint is GET-only and sends `text/event-stream`, a connection comment, periodic keep-alives, and version-update events.
- At most 64 concurrent event streams are accepted. Additional clients receive `503` with `Retry-After: 5`; clients disconnected by the browser are removed from the active set and their heartbeat timer is cleared.
- Closing the HTTP server ends active event streams and clears their heartbeat timers.

## Filesystem watcher recovery

- The development watcher reports synchronous `fs.watch` registration failures and asynchronous watcher errors through its error callback. It retries missing registrations with bounded exponential backoff, starting at 250 ms and capping at 30 seconds. A successful retry is followed by a debounced project refresh so changes made during the outage can be reconciled.
- A metadata reconciliation scan runs every 10 seconds by default; the internal watcher option accepts intervals from 1 second to 60 seconds. It checks the config content digest and recursively records path/type, file identity, size, and timestamps under the configured pages/public trees. A changed signature schedules the same debounced project refresh as a native event, providing a fallback for silently dropped notifications. Public file contents are not hashed by this scan, so an adversarial same-size rewrite that preserves all observed metadata is outside this fallback's guarantee.
- Closing the watcher cancels pending refresh, reconciliation, and retry timers, closes active filesystem watchers, and causes an in-flight metadata scan to stop at its next traversal boundary.
- The reconciliation scan is proportional to the number of filesystem entries. An ad hoc sequential `readdir`/`lstat` traversal model over 2,213 files/directories (1,000 routes and 200 assets) on Node.js 22.22.3/Linux x64 took 102–150 ms across four scans. This approximates but does not directly profile the production signature function; it is workload-specific, not a performance guarantee. Larger trees incur proportionally more metadata I/O.

## Boundaries

- The default bind host is loopback. Binding to another interface is an explicit development configuration choice.
- Streaming pins an opened file across path replacement and checks that the delivered byte count matches the advertised length. It does not create a content snapshot: same-size in-place modifications during transfer may affect the bytes read.
- Source-path revalidation rejects ordinary symlink and replacement changes between discovery and access. It is defense in depth, not an OS-wide atomic path-resolution guarantee against an unrelated process racing path components after validation.
- The 8 KiB request-target cap, 16 KiB parser cap, 64-active-ordinary-request cap, 64-stream cap, and 256-connection ceiling are conservative implementation limits, not negotiated protocol values. The timeout values are also explicit implementation policy. Changes to any limit or timeout must update the integration tests and this contract.
- The connection ceiling applies to accepted sockets in one Node.js server process. The operating-system listen backlog and incoming connection attempts before acceptance are outside the application-level limit.
- Behavior still depends on the supported Node.js HTTP/filesystem implementation. Provider hosting, production caching, compression, range requests, and deployment routing are outside this contract.
