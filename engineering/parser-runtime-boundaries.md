# Parser and input-resource boundary review

Internal Phase 8 audit. This records the parser/runtime call paths, a stack-depth failure found and fixed, and resource boundaries that remain deliberately unbounded. It is not a claim of browser conformance or arbitrary-size input safety.

## Parser call paths

| Input / operation | Behavior and principal cost | Boundary / coverage |
| --- | --- | --- |
| Config JSON (`loadProjectConfig`) | Reads the complete config text and calls `JSON.parse`; watcher signatures also read/hash config bytes | No config byte limit. Configuration is local project input and there is no agreed compatibility budget. Malformed JSON retains its parser cause. |
| Page/layout/404 HTML | Reads complete UTF-8 sources; parse5 builds a source-location DOM. Composition performs tree scans and serialization; no-layout root builds preserve source bytes | No file-size or DOM-node limit. DOM memory scales with source/tree size. Tree scans in vjsRouter are now iterative to avoid JavaScript call-stack growth with deep documents. |
| HTML URL rewriting | parse5 builds a full DOM with source locations; attributes and supported style content are scanned; disjoint source spans and replacements are joined in one pass | No input-size limit. Replacements and parser DOM add memory proportional to transformed source. Root base-path fast path returns source unchanged. |
| CSS URL rewriting | PostCSS builds a whole stylesheet AST; postcss-value-parser parses values; declarations/rules are walked and serialized | Non-root CSS rewriting buffers and may hold source, AST, and output simultaneously. No CSS size/nesting quota; malformed CSS is classified with its original cause. |
| Public assets | Ordinary assets are streamed during build and ordinary dev requests; hashing is streaming | Non-root CSS is the exception because rewriting requires the full stylesheet in memory. Length checks protect streamed responses/build copies against size changes, not same-size mutation. |
| Watcher tree reconciliation | Recursively scans configured page/public trees and hashes sorted path + metadata records; large asset contents are not hashed each poll | Work/memory scale with tree entry count. No file-count/depth quota; metadata-preserving changes can evade the signature by design. |
| HTTP parser/request target | Node HTTP header size is capped at 16 KiB; request target at 8 KiB; active handlers, SSE clients, and TCP connections are capped | These server-side request limits do not bound local project file sizes or total project tree size. |

## Deep-tree stack failure and correction

Both HTML modules previously used recursive visitor functions over parse5 trees. A local 12,000-level nested `<div>` document reliably produced `RangeError: Maximum call stack size exceeded` in `rewriteHtmlUrls`, despite parse5 successfully producing the tree. Both visitors now use explicit LIFO worklists, preserving depth-first document order and traversing template contents after ordinary child nodes. Regression coverage exercises 12,000 nested elements through non-root URL rewriting and layout composition, including a URL inside `<template>`.

The same probing found a second recursion boundary: `postcss-value-parser`'s public `walk()` and `toString()` recurse through nested function values. A 6,000-level CSS function value could throw `RangeError` inside rewriting. The vjsRouter CSS URL walker and value serializer now use iterative worklists too; 12,000-level nested function values are covered for both declarations and `@import` parameters.

These changes remove dependence on JavaScript recursion in vjsRouter's HTML/CSS tree walks and CSS value serialization. They do not cap memory: parse5's DOM, source locations, parser ASTs, output serialization, and replacement arrays still grow with input size. The parsers must create their trees before our iterative visitors run.

## Deliberate boundary decision

No arbitrary config/page/CSS/tree-size quota was added. vjsRouter operates on a local project tree, and a limit would become a compatibility contract without an agreed maximum site or deployment target. For now, the contract is proportional resource use, streamed handling where semantics permit it, clear failure causes, and explicit limits at the remotely reachable HTTP protocol boundary. If real workloads or threat models require hard caps, define separate limits for config bytes, per-page bytes, transformed CSS bytes, route/asset counts, and aggregate build resources; ensure validation happens before allocation and add just-under/just-over tests. Do not infer a supported maximum from the 12,000-depth regression fixture or synthetic benchmark workloads.
