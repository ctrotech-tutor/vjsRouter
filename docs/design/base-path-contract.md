# Deployment base-path contract

**Status:** Initial behavior implemented; host-specific deployment rules remain unverified  
**Date:** 2026-12-06

## Purpose

A static site may be published below a host path, such as `https://example.test/docs/`, rather than at `/`. `basePath` describes that mount point. It does not change the files’ relative layout: the host still receives `index.html`, `about/index.html`, and public files in the configured output directory.

## Configuration

`basePath` is optional and defaults to `/`. A non-root value uses lower-case ASCII route-style segments and a leading slash, for example `/docs/` or `/manual/v2/`. A missing trailing slash is normalized. Query strings, fragments, backslashes, percent escapes, empty segments, and `..` are rejected.

## URL behavior

- The root route becomes `/docs/`; `/docs/about/` maps to the same `about/index.html` build output as before.
- Dev requests and assets are served beneath the configured prefix. Requests outside it do not alias into the site.
- Canonical redirects stay within the prefix and keep their query string.
- Root-relative local URLs in HTML URL attributes are prefixed. This includes `href`, `src`, `action`, `formaction`, `poster`, `cite`, `data`, `background`, `manifest`, and `xlink:href`. `srcset` candidates are handled individually.
- Root-relative CSS `url(...)` and `@import` references are prefixed in inline styles, `<style>` blocks, and public `.css` files.
- URLs that are already under the prefix, relative URLs, fragments, `data:` URLs, absolute URLs, and protocol-relative URLs are left alone.
- The dev-only reload script and event stream are also mounted under the prefix; production HTML and assets contain no reload client.

The tool does not rewrite URL strings inside JavaScript, arbitrary text, `srcdoc`, or meta-refresh content. JavaScript-generated URLs must use the configured prefix themselves. If an HTML transformation is required, source offsets are used so unrelated markup and formatting remain unchanged.

## Verification boundary

The contract is defined over a built directory mounted at `basePath`. A static host still needs to map requests beneath that path to the built files and serve directory indexes; this tool cannot configure every host’s rewrite rules. Verify the chosen host separately before describing its behavior as supported.

## Acceptance cases

- Root and nested pages, assets, redirects, and dev-only endpoints use the prefix consistently.
- Root-relative HTML URLs, `srcset`, inline CSS, style blocks, and public stylesheet URLs are prefixed; external, already-prefixed, fragment, data, and relative URLs are unchanged.
- CSS and HTML source outside the modified URL value remain byte-for-byte unchanged.
- Invalid base paths fail configuration validation with a message naming `basePath`.
- A build at `/` stays byte-identical to the existing default behavior.
- Build and dev agree on the same prefixed URL map while writing the same relative file tree.
