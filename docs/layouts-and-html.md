# HTML documents and shared layouts

vjsRouter works with full HTML documents, not template fragments. This keeps every page understandable and usable as a normal browser document.

## Requirements for a page

Every route page must be named `index.html` and contain a doctype, `<html>`, `<head>`, and `<body>`. Without a shared layout, the page must contain exactly one `<title>` in its head. With a shared layout, the page and layout may each have at most one title, and the composed document must have exactly one title; a layout title can supply it when the page omits one.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>About | Field Notes</title>
  <meta name="description" content="About this small site.">
</head>
<body>
  <main>
    <h1>About this site</h1>
    <p>Write the page as ordinary HTML.</p>
  </main>
</body>
</html>
```

A page with invalid or incomplete HTML fails `check` and `build` with a message naming the source page. Duplicate HTML attributes are rejected rather than silently discarded. HTML parsing follows HTML5 repair rules; avoid relying on invalid markup being repaired in a particular way.

## One optional site-wide layout

Place `_layout.html` directly in the configured pages directory. It must also be a complete HTML document and contain exactly one `<!-- vjs:head -->` comment inside `<head>` and one `<!-- vjs:content -->` comment inside `<body>`.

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

The layout supplies shared site structure. For each route, vjsRouter inserts the page's head contents at the head slot and body contents at the content slot. The page's `<title>` replaces the layout title when both are present. A page's `lang` value takes precedence over the layout's value.

Matching charset and viewport metadata supplied by both documents is deduplicated when the values agree; conflicting values are errors. Each document may contain at most one title. Other head elements—such as descriptions, stylesheets, and page-specific metadata—are retained according to their position around the slot.

An unknown `vjs:` marker, duplicate slot, missing slot, or slot in the wrong part of the document is an error. Marker comments in a page are ordinary page content; layout slots are recognized only in the layout.

## Not-found pages

An optional `404.html` belongs directly in the pages directory and must satisfy the same complete-document rules. It is not a route. The build emits it as `dist/404.html`, and the development server uses it for unknown paths with a 404 response. If a layout exists, it also wraps the custom 404 document. Without a custom page, vjsRouter generates a small default not-found document.

A static host may serve `404.html` for unknown paths, but host behavior varies. See [deployment](deployment.md) and test your chosen host.

## What layouts do not do

vjsRouter supports one project-wide layout only. It does not have nested layouts, route-specific layout selection, frontmatter, components, or server-side template execution. Use ordinary HTML and browser features for page-specific behavior.

## See also

- [Getting started](getting-started.md)
- [Route rules](design/route-contract.md)
- [Troubleshooting](troubleshooting.md)
