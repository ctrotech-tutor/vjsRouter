# Layout composition spike

**Status:** Accepted for the current v0.1 scaffold; release API remains provisional

**Date:** 2026-12-06

## Question

Can a site author keep pages and layouts as complete, recognizable HTML documents while the build tool combines them into a static page?

## Experiment

The isolated prototype in [`experiments/layout-composition/`](../../experiments/layout-composition/) parses the layout and page as HTML documents and uses two HTML-comment slots:

```html
<head>
  <!-- vjs:head -->
</head>
<body>
  <main>
    <!-- vjs:content -->
  </main>
</body>
```

The page supplies its `<head>` children and `<body>` children. The layout provides the outer document and shared markup. The page title overrides the layout title when both exist, and the composed output must have exactly one title. A page-level `lang` overrides the layout. The layout owns the doctype and outer attributes other than `lang`. Matching charset and viewport metadata are deduplicated; conflicts and repeated metadata within either input are errors. The prototype rejects missing, duplicate, misplaced, and unknown `vjs:` markers.

## Result

The experiment supports using comments as the insertion points: the source remains recognizable HTML, and a standards-aware parser can compose it without treating markup as text. The product suite now checks slot behavior, title and language precedence, document metadata, source-path diagnostics, full-document requirements, and representative scripts, styles, SVG, `noscript`, comments, and Unicode. No-layout builds at the default root base path are also checked to preserve source HTML byte-for-byte; configured base paths still rewrite supported root-relative URLs.

The cost is explicit: parsing and serializing a page with a layout can normalize formatting, so composed output is not promised to be byte-for-byte identical to either input. Representative fixtures pass, but this does not prove behavior for every valid HTML construct or every browser.

## Accepted scaffold decision

For the current v0.1 scaffold, use these deliberately small rules:

- One optional project-wide `src/pages/_layout.html` applies to every page. If it is absent, pages are emitted without composition.
- No per-page layout selection, nested layouts, or inheritance in the first release.
- Page and layout inputs are complete HTML documents, not fragments.
- The layout has one `<!-- vjs:head -->` insertion point in `<head>` and one `<!-- vjs:content -->` insertion point inside `<body>`. Markers are recognized throughout template content too: hidden, duplicate, misplaced, or unknown layout markers are rejected rather than silently ignored in inert `<template>` trees. Marker-like comments authored by the page itself are page content and are preserved.
- The page title and `lang` take precedence when supplied. Charset and viewport metadata must agree if present in both inputs; matching duplicates collapse to one.
- HTML5 parser repair is part of the composition boundary: omitted optional list-item end tags and block-triggered paragraph closure are normalized according to parse5, and repeated composition is byte-deterministic. Duplicate HTML attributes are rejected with a source line/column diagnostic rather than silently dropping a value. This does not promise to repair or validate every malformed document.

These rules describe the current scaffold, not a stable published API. The implementation is in `src/html/compose.ts`; integration tests verify representative markup, metadata handling, useful source-path errors, and the no-layout byte-preservation path. The isolated experiment remains a comparison reference rather than product code.

Future changes to fragment support, per-page layouts, nested layouts, or parser behavior should revisit this decision explicitly and add fixtures before changing the contract.

## Run the experiment

```sh
cd experiments/layout-composition
npm install
npm test
node compose.mjs examples/_layout.html examples/about.html
```

## Verification boundary

At the time of this 2026-12-06 spike, the product suite had 70 tests; that is a historical count, not the current suite size. The configured CI matrix runs Node.js 22.18 and 24 across Linux, macOS, and Windows. The HTML fixtures are representative regression coverage, not a claim of exhaustive standards conformance or browser validation. Layout-composition tests exercise the build-time transformation with HTML fixtures; browser E2E coverage for the optional experimental browser runtime is separate and does not establish exhaustive standards conformance.
