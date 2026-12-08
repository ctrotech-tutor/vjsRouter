# Deployment base-path contract

**Status:** Implemented with a reference static-mount smoke test; host-specific deployment rules remain unverified

**Date:** 2026-12-06

## Purpose

A static site may be published below a host path, such as `https://example.test/docs/`, rather than at `/`. `basePath` describes that mount point. It does not change the files’ relative layout: the host still receives `index.html`, `about/index.html`, and public files in the configured output directory.

## Configuration

`basePath` is optional and defaults to `/`. A non-root value uses lower-case ASCII route-style segments and a leading slash, for example `/docs/` or `/manual/v2/`. A missing trailing slash is normalized. Query strings, fragments, backslashes, percent escapes, empty segments, and `..` are rejected.

## URL behavior

- The root route becomes `/docs/`; `/docs/about/` maps to the same `about/index.html` build output as before.
- Dev requests and assets are served beneath the configured prefix. Requests outside it do not alias into the site.
- Canonical redirects stay within the prefix and keep their query string.
- Root-relative local URLs in HTML URL attributes are prefixed. This includes `href`, `src`, `action`, `formaction`, `poster`, `cite`, `data`, `background`, `manifest`, and `xlink:href` (including SVG namespaced source attributes). `srcset` and `imagesrcset` candidates are handled individually.
- Root-relative CSS `url(...)` and `@import` references are prefixed in inline styles, `<style>` blocks, and public `.css` files. CSS `url()` function names are matched case-insensitively, including nested functions such as `image-set()`.
- Simple and hexadecimal CSS escapes in URL values and `url()` function names are decoded for root-relative detection. If the decoded value is relative or external, its original escape spelling is preserved. Escaped-newline continuations and trailing/incomplete escapes are conservatively left unchanged rather than interpreted.
- A path already beneath the prefix is not prefixed twice. The exact mount path is normalized with a trailing slash (`/manual` becomes `/manual/`); similarly named paths outside the prefix boundary (`/manualish`) are ordinary root-relative paths and become `/manual/manualish`. Query strings and fragments are retained.
- URLs that are already under the prefix, relative URLs, fragments, `data:` URLs, absolute URLs, and protocol-relative URLs are left alone.
- The dev-only reload script and event stream are also mounted under the prefix; production HTML and assets contain no reload client.

The tool does not rewrite URL strings inside JavaScript, arbitrary text, `srcdoc`, or meta-refresh content. JavaScript-generated URLs must use the configured prefix themselves. If an HTML transformation is required, source offsets are used so unrelated markup and formatting remain unchanged.

## Verification boundary

A product integration test builds a prefixed site and serves the build directory through a small reference static-mount adapter. It checks that the root page, a nested page, rewritten CSS and assets, and the base-path alias work when requests beneath the prefix map to the build directory. It also verifies that the build tree stays unprefixed. This tests the artifact contract, not any provider's implementation.

A static host still needs to map requests beneath that path to the built files and serve directory indexes; this tool cannot configure every host’s rewrite rules. Provider-specific deep-link and custom-404 behavior remain unverified. Test the chosen host separately before describing its behavior as supported.

## Acceptance cases

- Root and nested pages, assets, redirects, and dev-only endpoints use the prefix consistently.
- Root-relative HTML URLs, every documented URL attribute (including SVG `xlink:href`), `srcset` and `imagesrcset` candidates, inline CSS, style blocks, and public stylesheet URLs are prefixed; external, already-prefixed, fragment, data, and relative URLs are unchanged.
- Prefix matching respects path boundaries, preserves query strings and fragments, and does not duplicate a prefix.
- CSS URL functions are handled in declarations, nested functions, and imports regardless of the function-name casing; comments and CSS strings are not treated as URLs.
- URL-shaped text inside scripts, `srcdoc`, meta refresh, and ordinary text is not rewritten.
- CSS and HTML source outside the modified URL value remain byte-for-byte unchanged; malformed CSS fails with a `basePath` processing diagnostic.
- Invalid base paths fail configuration validation with a message naming `basePath`.
- A build at `/` stays byte-identical to the existing default behavior.
- Build and dev agree on the same prefixed URL map while writing the same relative file tree.
