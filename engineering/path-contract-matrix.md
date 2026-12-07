# Request path contract matrix

This is the Phase 0 executable-contract inventory for route paths. It records behavior at the library boundary before more path or URL work. The cases are mirrored by table-driven tests in `test/product.test.mjs`; update both in the same change when policy changes.

The examples use a site with `/` and `/about/` routes. “Normalize” is the result of `normalizeRequestPath`; “resolve” is dev page routing. Asset matching is intentionally separate: assets match their exact encoded URL pathname and do not inherit the route rule that adds a trailing slash.

## Route normalization and resolution

| Request target | Normalized pathname | Page result | Notes |
| --- | --- | --- | --- |
| `/` | `/` | page | Root canonical URL. |
| `/index.html` | `/` | 308 to `/` (retaining a query when present) | Root index alias. |
| `/about/` | `/about/` | page | Canonical nested route. |
| `/about` | `/about/` | 308 to `/about/` | Missing trailing slash. |
| `/about/index.html?from=nav` | `/about/` | 308 to `/about/?from=nav` | Index alias; query participates in neither matching nor filesystem mapping. |
| `/about//?from=nav` | `/about/` | 308 to `/about/?from=nav` | Repeated interior/trailing separators collapse to canonical route URL. |
| `/%61bout/` | `/about/` | 308 to `/about/` | Percent-encoded unreserved character canonicalizes once. |
| `/About/` | `/About/` | 404 | Matching is case-sensitive. |
| `/missing/` | `/missing/` | 404 | Valid shape, no discovered route. |
| `/%252e%252e/` | `/%252e%252e/` | 404 unless such a route exists (it cannot under current route-directory rules) | Decode exactly once; never double-decode `%252e` into `.`. |
| `/about?from=a%2Fb` | `/about/` | 308 to `/about/?from=a%2Fb` | Preserve the valid query on redirects. |

The `/?` notation in the first alias row is conditional shorthand, not a literal redirect target: with no query the redirect target is `/`; with `?x=1`, it is `/?x=1`.

Fragments are browser-side and are not part of an HTTP request target. The pure normalizer may expose a fragment when called with an abstract URL-like string, but route matching ignores it and HTTP redirects do not append it.

## Rejected request targets

The dev server must return 400 for malformed or unsafe request paths before any route, asset, or development-endpoint lookup. The normalizer must throw a `UserError` for these same unsafe path forms.

| Request target | Reason |
| --- | --- |
| `about/` | Not an origin-form path beginning with one slash. |
| `//example.test/` | Authority/protocol-relative form, not a site path. |
| `/%ZZ/` | Malformed percent escape. |
| `/a%2Fb/`, `/a%2fb/` | Encoded path separator. |
| `/a%5Cb/`, `/a%5cb/`, `/a\b/` | Encoded or literal backslash separator. |
| `/./about/`, `/../about/`, `/%2e/about/`, `/%2E%2e/about/` | Dot segments are unsafe, even when URL parsing would normalize them. |
| `/a%00/`, `/a%1F/`, `/a%7F/` | Encoded NUL/control characters. |

## Asset and base-path rules

- `/assets/site.css` matches only the discovered asset with that URL pathname. It is not changed into `/assets/site.css/` by page-route normalization.
- Percent-encoded unreserved characters are decoded once and re-encoded canonically for lookup: `/assets/%73ite.css` matches `/assets/site.css`. A trailing slash remains significant and `/assets/site.css/` does not match the file.
- Unsafe path validation happens before asset matching; e.g. `/%2e%2e/assets/site.css` is 400, not an alias for a valid asset.
- Development endpoints use the same canonical segment path and unsafe-path rejection rules; `/%5F%5Fvjsrouter/client.js` resolves to the client endpoint, while traversal aliases are rejected.
- With `basePath: "/docs/"`, route `/about/` is `/docs/about/`, and asset `/assets/site.css` is `/docs/assets/site.css`; requests outside `/docs/` do not alias into the site.
- Prefix comparison is segment-aware: `/docs-old/` is not inside `/docs/`.

## Required invariants

1. A normalized pathname is idempotent: normalizing it again yields the same pathname and `needsRedirect: false`.
2. A request path is never joined to a filesystem path. Routing selects a discovered entry; assets match discovered URL paths; output paths come from the manifest.
3. Valid route aliases redirect only when the canonical target exists; a missing path is a 404 rather than a redirect to a guessed route.
4. Root and non-root base paths preserve the same relative output tree.
5. Pure-function tests cover normalization and resolution; raw HTTP tests cover URL-parser normalization that high-level clients may perform before sending.
