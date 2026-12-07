# Layout composition spike

**Status:** Provisional direction; not a product contract  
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

The experiment supports using comments as the insertion points: the source remains recognizable HTML, and a standards-aware parser can compose it without treating markup as text. Ten tests now cover slots, titles, metadata, language, full-document requirements, and representative scripts, styles, SVG, `noscript`, comments, and Unicode. The test suite and CLI smoke test pass on the available Node.js 22 runtime.

The cost is explicit: parsing and serializing normalizes formatting, so the generated output will not be byte-for-byte identical to source. The prototype checks important structures but does not yet prove behavior across every valid HTML construct or browser.

## Provisional decision

For the first release, continue with these deliberately small rules:

- One optional project-wide `src/pages/_layout.html` applies to every page. If it is absent, pages are emitted without composition.
- No per-page layout selection, nested layouts, or inheritance in the first release.
- Page and layout inputs are complete HTML documents, not fragments.
- The layout has one `<!-- vjs:head -->` insertion point in `<head>` and one `<!-- vjs:content -->` insertion point inside `<body>`.
- The page title and `lang` take precedence when supplied. Charset and viewport metadata must agree if present in both inputs; matching duplicates collapse to one.

These are candidate product rules, not a public promise. The initial product slice now has a typed implementation of the same composition rules in `src/html/compose.ts`, with integration coverage. Keep the isolated experiment as a comparison reference; do not copy it wholesale into the product implementation.

Before accepting the contract, validate error messages include source paths, run a broader HTML fixture set, inspect generated output, and verify that a project with no layout remains untouched.

## Run the experiment

```sh
cd experiments/layout-composition
npm install
npm test
node compose.mjs examples/_layout.html examples/about.html
```

## Exit criteria

Promote this approach from provisional to accepted only after a second pass covers layout selection and head rules, representative fixtures are tested, and the resulting source/output examples still feel simpler than duplicating page shells.
