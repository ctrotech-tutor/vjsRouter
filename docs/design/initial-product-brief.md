# Initial product brief

**Status:** Proposed direction for discussion  
**Date:** 2026-12-06  
**Project name:** Not decided

## One-sentence product idea

A small, static-first tool that helps people organize ordinary HTML pages into a dependable multi-page site—with predictable URLs, shared layouts, a local development server, and deployable static output, without requiring a frontend framework.

## The problem

People who choose HTML, CSS, and JavaScript should not have to invent their own project structure, route conventions, local server behavior, or deployment rules just to make a multi-page site maintainable. Copying the same page shell everywhere is error-prone; adopting a full-stack framework can be more machinery than the site needs.

## Who this is for

The first audience is people building small to medium-sized sites with HTML, CSS, and JavaScript: learners, independent developers, and teams making portfolios, documentation, campaign sites, and simple content sites. They want a clear folder structure and reliable routes without first learning a component framework.

This is not initially for teams that need authentication, a database, server actions, real-time state, or a hosted rendering platform. Those needs may justify a server framework; this tool should not pretend otherwise.

## Product promise

- Pages are authored as HTML, not JSX or a new page language.
- Routes follow a documented, predictable convention.
- The local server and production build agree about which URL serves which page.
- The build produces ordinary files that can be inspected and hosted as a static site.
- Browser JavaScript is optional for basic page navigation.
- Errors identify the file and route involved and suggest a useful next step.

“Plain HTML” describes the pages and output—not a promise that the build tool performs no processing. Shared layouts need composition, and the tool must be honest and explicit about how that works.

## Proposed first release

### Include

1. A Node.js CLI with `dev`, `build`, and `check` commands.
2. A small, documented default project structure.
3. File-to-URL routing for concrete HTML pages, including a root page and a not-found page.
4. A local server that handles direct requests and refreshes consistently with the production output.
5. Static output with configurable source and output directories, plus an optional documented base path for deployment below a host root.
6. One shared-layout mechanism, selected after a small prototype verifies that it is understandable and preserves valid HTML.
7. Helpful diagnostics for duplicate routes, missing pages, invalid configuration, and output conflicts.

### Defer

- Client-side route interception or a single-page-app runtime.
- Dynamic URL segments and catch-all routes. Add them only with a clear static-generation story; a static build cannot create an unlimited set of parameterized pages without a known path list or a server.
- Server rendering, API routes, authentication, database integration, component frameworks, hydration, and a new programming language.
- Plugin systems and multi-package/monorepo structure.

## Navigation and web-platform principles

A route is first a real URL served by a real page. Use normal `<a href>` links and native document navigation in the first release. A user must be able to open a deep link, refresh it, and use Back and Forward without JavaScript being required for the page to exist.

If client-side navigation is added later, it must be opt-in and preserve a complete native-navigation fallback. It must correctly handle focus, scroll, page titles, cancellation, errors, and history—not just replace an element's HTML. The browser Navigation API is worth evaluating, but it should not be the only supported path.

## Layout decision to validate before implementation

A static site needs shared layouts, but HTML has no built-in file-include mechanism. There are four broad choices: duplicate markup, compose at build time, compose on a server, or load components in the browser. For this product, build-time composition best matches static output and optional JavaScript, but it introduces a source convention.

Before implementing it, prototype two or three small examples and evaluate:

- Is the source recognizable as HTML in ordinary editors?
- Is the insertion point explicit and understandable?
- Can nested layouts and page metadata be handled without a large template language?
- Does composition preserve scripts, styles, comments, doctypes, SVG, and meaningful whitespace?
- Are missing, duplicate, or circular references reported clearly?
- Can the generated output be understood without knowing the source convention?

Do not build a general-purpose templating language in the first release.

An isolated spike tested comment-based `head` and `content` slots with full HTML documents. The current v0.1 scaffold accepts one optional project-wide `src/pages/_layout.html`, with no per-page selection or nested layouts. Pages and layouts must be complete HTML documents; layout composition uses a parser and may normalize formatting, while a project without a layout avoids composition serialization (at the default root base path, page HTML is emitted byte-for-byte; configured base paths still rewrite supported URLs). These are scaffold decisions rather than a stable release API. See [the layout composition decision and verification boundary](layout-composition-spike.md) and its runnable experiment under `experiments/layout-composition/`.

The first route-contract proposal maps `index.html` files in `src/pages/` to slash-terminated URLs and matching output directories. It excludes dynamic routes and requires lower-case ASCII kebab-case folders for portability. The current vertical slice uses one manifest for the local server and static build; twenty-two product tests cover route and URL validation, directory and base-path configuration, layout composition, builds, server behavior, automatic dev-server refresh after file changes, and serving a prefixed build through a reference static-mount adapter. The adapter verifies the build artifact contract, not a real provider; provider-specific deep-link and custom-404 behavior remain unverified. The dev watcher depends on filesystem notifications and reloads open pages through a development-only same-origin script and EventSource connection; a page’s Content Security Policy must allow both. See the [proposed route contract](route-contract.md), [configuration contract](configuration-contract.md), [base-path contract](base-path-contract.md), and `experiments/route-contract/`.

## Reliability and performance bar

- Treat URL normalization, route precedence, encoded path segments, trailing slashes, query strings, fragments, and base paths as documented behavior—not incidental implementation details.
- Keep route matching as pure logic where possible, separate from filesystem and HTTP concerns.
- Ensure the development server does not silently make a broken static deployment appear correct.
- Avoid regular expressions for rewriting HTML. If HTML transformations are needed, use a standards-aware parser and test transformations on real fixtures; leave untouched files alone where possible.
- Start with the Node test runner for unit and integration tests. Add real-browser tests before shipping client-side navigation.
- Measure build performance with representative sites before optimizing. Do not trade understandable behavior for speculative speed.

## Implementation and package direction

- Implement in TypeScript and publish compiled JavaScript for Node.js; do not require TypeScript in users’ projects.
- Target a supported Node.js LTS baseline and test the declared support range in CI. The current CI matrix checks the minimum Node.js 22.18.0 and the Node.js 24.x line; expand it when the supported range changes.
- Start as one npm package. Keep the CLI thin and organize internals around responsibilities: configuration, route discovery/matching, HTML composition, build, local server, and optional browser code.
- Keep the public API small. Add package exports only for APIs we intend to support; do not expose internal modules accidentally.
- Keep generated output separate from source. Inspect the npm tarball with a dry run before publishing.

## Suggested repository shape

```text
src/
  cli/          command parsing and user-facing commands
  config/       load and validate project configuration
  routes/       discover pages, normalize paths, match routes
  html/         layout composition and HTML transformations
  build/        produce static output
  dev-server/   local HTTP serving
  client/       optional browser enhancement, when it exists
  errors/       structured diagnostics
  index.ts      supported programmatic entry point, if needed

test/
  unit/
  integration/
  fixtures/

docs/
  getting-started.md
  concepts/
  reference/

examples/
```

This is a starting boundary map, not a requirement to create every directory on day one. Keep the repository a single package until a real release or dependency boundary calls for more.

## Documentation and code-writing standard

- The README should explain what the tool is, who it is for, requirements, the quickest working example, and links to fuller guides.
- Keep examples runnable and test them where practical. Describe actual behavior and limitations; avoid claims such as “blazing-fast” or “everything you need” unless they are demonstrated.
- Use clear names and small, cohesive modules. Comments should explain why a non-obvious choice exists, not restate the code.
- Write in direct, natural language for an international audience. Prefer short examples and concrete error messages over marketing language or filler.
- Update user-facing docs with behavior changes. Treat documentation as part of the product, not launch cleanup.

## Success criteria for the first release

A new user can create a small site, understand where pages go, run it locally, build it, and deploy the output without learning a framework-specific component model. Deep links and refreshes work. The HTML output is inspectable. When something is wrong, the tool explains what happened and how to fix it.

## Resolved pre-release decision

**Route folders stay lower-case ASCII kebab-case for v0.1.** Unicode page content remains supported, but Unicode route-directory names are rejected rather than normalized or transliterated. This keeps the filesystem-to-URL mapping explicit and portable while Unicode normalization, percent-encoding, case-collision, and cross-platform filesystem rules remain unspecified. See the [route contract](route-contract.md) for the rule and rationale.

## Open decisions before the first release

1. Which static host should be used to verify deep links, canonical redirects, and 404 behavior? The reference static-mount test verifies the artifact contract but is not a provider deployment.
2. What name and npm package name are available and appropriate? Keep these undecided until the scope and identity are clearer.

## Research references

- [Enhance routing](https://enhance.dev/docs/routing/) and [project structure](https://enhance.dev/docs/conventions/structure): a close HTML-first, file-routed framework to compare against.
- [Astro pages](https://docs.astro.build/en/basics/astro-pages/) and [routing](https://docs.astro.build/en/guides/routing/): file-based routing, HTML pages, layouts, and dynamic-route behavior.
- [Eleventy](https://11ty.dev/?three=) and [WebC](https://www.11ty.dev/docs/languages/webc/): static generation and HTML-authored composition approaches.
- [Node.js TypeScript support](https://nodejs.org/api/typescript.html), [Node.js releases](https://nodejs.org/en/about/previous-releases), and [Node.js test runner](https://nodejs.org/api/test.html): runtime, distribution, support, and test considerations.
- [WHATWG navigation APIs](https://html.spec.whatwg.org/dev/nav-history-apis.html) and [MDN Navigation API](https://developer.mozilla.org/en-US/docs/Web/API/Navigation_API): current browser navigation options and support considerations.
- [parse5](https://parse5.js.org/): standards-aware HTML parsing and serialization.
- [Google developer documentation style](https://developers.google.com/style) and [documentation best practices](https://google.github.io/styleguide/docguide/best_practices.html): practical editorial guidance.
