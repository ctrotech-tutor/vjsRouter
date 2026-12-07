# Layout composition spike

This is a small, isolated experiment—not part of the product API. It tests whether full HTML documents can be combined with a shared layout using ordinary HTML comments as insertion points. `_layout.html` is the proposed filename for a single project-wide layout in the first release; this spike does not implement automatic discovery.

## Try it

From this directory, install the single dependency and run the tests:

```sh
npm install
npm test
node compose.mjs examples/_layout.html examples/about.html
```

The output is written to standard output. Both inputs must be complete HTML documents. The page supplies its `<head>` children and `<body>` children; the layout supplies the document shell. The layout must contain exactly one `<!-- vjs:head -->` directly inside `<head>` and one `<!-- vjs:content -->` somewhere inside `<body>`. If both page and layout provide a title, the page title wins; the composed document must have exactly one title. A page-level `lang` overrides the layout’s `lang`. Matching charset and viewport metadata are deduplicated; conflicting values or repeated entries in one input are errors. The layout owns the doctype and outer document attributes other than `lang`.

## What this experiment can tell us

- The source stays recognizable as HTML; comments are valid HTML and have no visible effect on their own.
- Layout composition needs a standards-aware parser. The implementation uses `parse5` rather than attempting to rewrite markup with regular expressions.
- Missing, duplicate, misplaced, and misspelled insertion markers can produce clear errors.

## What it does not decide

This experiment does not select how a page chooses a layout, how nested layouts work, whether pages must be full documents, how metadata is merged, or whether this dependency belongs in the eventual product. It also does not yet preserve original formatting byte-for-byte: parse/serialize can normalize markup. Those questions need explicit decisions and fixtures before this approach becomes production code.
