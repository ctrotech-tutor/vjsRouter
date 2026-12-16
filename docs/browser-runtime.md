# Browser layout runtime (experimental)

The optional browser runtime composes a complete HTML page with a shared HTML layout at page load. It is for authors who can host ordinary HTML files but do not want to install Node.js, initialize a vjsRouter project, or run the CLI. It does not replace the vjsRouter CLI or the static-build workflow.

> **Release status:** The optional browser runtime first shipped experimentally in v0.3.0; the current npm release is v0.4.0 and retains that experimental feature. The v0.4.0 CLI release adds explicit interrupted-build recovery without changing the browser runtime contract. The pinned jsDelivr URL below targets the v0.3.0 runtime artifact used in the demo's manual browser smoke test from the demo directory's own origin root. This does not guarantee availability on every network or hosting setup; keep production URLs version-pinned and verify the CDN response from your deployment environment.

This is an experimental feature, not a supported router or a replacement for the CLI's validation and build guarantees.

## What it does—and does not do

- Fetches one same-origin layout document and fills its `vjs:head` and `vjs:content` slots.
- Keeps page documents complete and usable without JavaScript; on fetch or composition failure, it warns in the console and leaves the original page in place.
- Preserves normal browser links and full-page navigation. It does not intercept routes or use the History API.
- Does not scan files, validate a site, rewrite asset paths, run a development server, or produce build output.
- Does not support `file://`, subpath/base-path deployments, or executable scripts in the fetched layout.

Your host must serve each page at its URL and serve the shared layout. Folder-based URLs work only if the host maps those folders to the expected `index.html` files.

## Add the script to a page

Keep each route as a full HTML document with its own title and useful content. Put one configured module script directly inside `<head>` or `<body>` on pages that use the shared layout:

```html
<script
  type="module"
  src="https://cdn.jsdelivr.net/npm/vjsrouter@0.3.0/lib/browser/runtime.js"
  data-vjsrouter-layout="/_layout.html"></script>
```

The version is pinned intentionally. Do not replace it with `latest` for a production site. The script must be included in every page that needs composition; ordinary links between those pages remain ordinary links.

## Create the shared layout

The layout is also a complete HTML document. Include exactly one `<!-- vjs:head -->` marker directly inside `<head>` and one `<!-- vjs:content -->` marker inside `<body>`:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My site</title>
  <link rel="stylesheet" href="/assets/site.css">
  <!-- vjs:head -->
</head>
<body>
  <header><a href="/">My site</a></header>
  <main><!-- vjs:content --></main>
  <footer>Made with plain HTML.</footer>
</body>
</html>
```

Use root-relative asset URLs such as `/assets/site.css` in the shared layout. Relative URLs can resolve differently from nested page routes. The initial runtime does not rewrite URLs or implement the CLI's `basePath` behavior. Serve the site from the origin root that these paths assume; for a local demo nested inside a larger repository, set the static server's document root to the demo folder. Opening it under a prefix such as `/examples/demo/` makes `/assets/...`, `/_layout.html`, and `/places/` resolve at the origin root instead, so the layout, styles, and links will fail.

## Composition behavior and limits

- The page's `<title>` and `lang` value take precedence over the layout's values.
- Matching page/layout charset or viewport metadata is deduplicated. Conflicting values or duplicate matching metadata cause composition to fail open.
- Live page nodes are moved rather than serialized and reparsed, preserving page listeners and avoiding a second intentional execution of page scripts.
- Executable scripts in the layout are rejected. `application/json` and `application/ld+json` data blocks are allowed. Keep executable behavior in the page documents.
- The layout URL must be same-origin with the page. Cross-origin redirects and URLs containing credentials are rejected.
- If JavaScript is disabled or the runtime cannot load, the visitor sees the original page—not the shared shell. Include the important page content in each document.

For multi-page routing, validation, base-path handling, asset rewriting, local development, and static output, use the existing [CLI workflow](getting-started.md). For the established CLI layout contract, see [HTML & layouts](layouts-and-html.md).

## Content Security Policy

The page's `script-src` must permit the CDN origin used for the module script. The same-origin layout fetch needs `connect-src 'self'`. Add these sources to an existing policy rather than replacing other required sources. Inline page scripts remain governed by your site's existing nonce/hash policy.

## Before deploying

1. Confirm that the pinned `vjsrouter@0.3.0` runtime artifact is published on npm and its CDN URL returns the module with a JavaScript MIME type and usable cross-origin module headers.
2. Test a direct page URL and a nested route on the actual host; verify that each page and the layout load directly.
3. Test with JavaScript disabled, the layout unavailable, and the browser network offline; each page should remain readable.
4. Click ordinary links, refresh deep links, and test back/forward. These should be normal full-document navigations.
5. Review the limitations above. If you need the CLI's validation, base paths, asset rewriting, or generated static files, keep using the CLI workflow.
