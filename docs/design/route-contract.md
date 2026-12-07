# Route and URL contract

**Status:** v0.1 route-segment policy decided; core behavior implemented in the initial vertical slice<br>
**Decision date:** 2026-12-06

## Goal

A page’s place in the source tree should make its URL and built file obvious. The development server and static build must use the same route table. URLs—not source filenames—are the public interface.

## Page convention

Only `index.html` files inside `src/pages/` create routes:

| Source file | Public URL | Build output |
| --- | --- | --- |
| `src/pages/index.html` | `/` | `dist/index.html` |
| `src/pages/about/index.html` | `/about/` | `dist/about/index.html` |
| `src/pages/guides/first-steps/index.html` | `/guides/first-steps/` | `dist/guides/first-steps/index.html` |

These paths show the defaults. `vjsrouter.config.json` can select different pages, public, and output directories without changing the route-to-output mapping. If `basePath` is not `/`, the public URLs shown here receive that prefix while the output tree stays the same; see the [configuration contract](configuration-contract.md) and [base-path contract](base-path-contract.md).

The optional `src/pages/_layout.html` is reserved for one project-wide layout and is not a route. The optional `src/pages/404.html` is the not-found page and builds to `dist/404.html`; it is not a normal route. If the project-wide layout exists, it also wraps the custom not-found page. Static assets live in `public/` and are copied to the output root, not mixed into the page tree. The `__vjsrouter/` output path beneath the configured base path is reserved for development-server endpoints and cannot be used for public files.

In the first release, other HTML files inside `src/pages/` are errors rather than silently ignored routes. Dynamic segments, catch-all routes, page aliases, nested layouts, and route-specific layout selection are deferred.

## Route-segment rules

**Decision for v0.1: keep route directories ASCII-only.** Each directory below `src/pages/` must use lower-case ASCII letters and digits separated by single hyphens (`about`, `getting-started`, `v2`). Reject uppercase, spaces, dots, underscores, brackets, repeated or trailing hyphens, and hidden directories with a diagnostic naming the path and rule. Unicode route folders (including NFC and NFD spellings) are rejected; the tool does not lowercase, normalize, transliterate, or silently rename route paths. This restriction applies to route directories, not to Unicode page content.

The decision favors a small and portable route contract over implicit URL/filesystem transformations. Unicode slugs need explicit choices for normalization, percent-encoding, case collisions, and filesystems that normalize names differently. Supporting them without those rules risks routes that build locally but collide or behave differently on another OS or static host. Revisit only if real user projects show ASCII routes are a meaningful blocker, and then specify those rules before widening the accepted syntax.

Matching is case-sensitive. The builder never forms an output path directly from an HTTP request; it matches a normalized URL against the discovered route table, then serves the known route entry. Symlinks under the page tree are rejected so route discovery cannot escape its source directory or loop.

## Canonical URLs

- The root page is `/`.
- Every non-root page uses a trailing slash: `/about/`.
- `/about` and `/about/index.html` are aliases for a known `/about/` route in the development server and receive a permanent redirect to the canonical URL.
- `/index.html` redirects to `/`.
- The query string does not participate in route matching and must be retained on redirects. A fragment is handled by the browser and is not sent in an HTTP request.
- Malformed percent escapes, dot segments, encoded or literal separators, and encoded control characters are rejected with a client error before URL-parser normalization can alias the path. Percent decoding occurs once; double-encoded data is never decoded a second time. The request path is matched against discovered routes and is never joined to the filesystem.
- Public-asset lookup canonicalizes each validated path segment once, so percent-encoded unreserved characters resolve consistently (`/assets/%73ite.css` and `/assets/site.css` name the same asset). Unlike page routes, asset matching preserves a trailing slash, so `/assets/site.css/` is not a file match.
- Unknown paths return 404. If a custom `404.html` exists, the dev server uses it with an HTTP 404 status; otherwise it uses a small built-in not-found response.

## Static-host contract

The build writes directory index files, not SPA fallbacks: `/about/` corresponds to `dist/about/index.html`. This works on conventional static hosts that serve an `index.html` in a directory. The build also emits `dist/404.html` for hosts that recognize that convention.

The tool must not claim that every host will redirect `/about` to `/about/` or honor `404.html` identically. A smoke test with Python’s built-in static server confirmed directory-index serving, a trailing-slash redirect, and direct access to the generated `404.html`; unknown paths still received the server’s default 404 response, not the custom page. This is a useful baseline, not a deployment guarantee. Document host-specific behavior only after testing that host. The local dev server must serve deep links the way the built directory structure intends, rather than applying a catch-all that masks missing output files.

## Shared route table

Route discovery produces a deterministic manifest with, at minimum, each canonical URL, source file, and output file. Both `build` and `dev` consume the same manifest. Sort routes deterministically and detect conflicts before writing output. A future client-side router may consume a generated version of this manifest; it must not invent a second route-matching convention.

## Acceptance cases

The implemented route contract is covered by tests for:

- Root and nested `index.html` mapping.
- Reserved `_layout.html` and `404.html` handling.
- Rejection of unsupported HTML files, invalid route segments, Unicode (including composed and decomposed spellings), and symlinks; acceptance of valid lower-case ASCII segments.
- Route ordering and deterministic output.
- Root, canonical and non-canonical paths, query strings, index-file aliases, encoded separators, malformed escapes, and unknown paths.
- Development-server redirects and 404 status codes.
- A built directory tree that serves the expected deep links on at least one conventional static server.

## Remaining decisions

1. Which static host(s) will be used for the first end-to-end deployment test?
2. Does the first public release need aliases/redirect configuration, or is the one canonical filesystem mapping sufficient?

## Related design notes

- [Initial product brief](initial-product-brief.md)
- [Layout composition spike](layout-composition-spike.md)
