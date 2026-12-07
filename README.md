# vjsRouter

An early experiment in making multi-page sites easier to organize with ordinary HTML. The initial direction is static-first: file-based page routes, a local server, and a static build, with no required browser-side router.

> **Status:** design and technical spikes are in progress. The product API and layout syntax are not final.

## Current development

Requires Node.js 22.18 or newer and npm.

```sh
npm install
npm test
npm run check
npm run build
npm run dev
```

The current scaffold is a working slice, not a stable release. It expects pages under `src/pages/`, public files under `public/`, and writes production output to `dist/`. `npm run build:tool` compiles the CLI; `npm run build` compiles it and builds this repository’s example site. The development server reads page content on each request; restart it after adding or removing pages or public files. See [the design notes](docs/design/initial-product-brief.md) for scope, current decisions, and known limitations.

## Design status

- [Initial product brief](docs/design/initial-product-brief.md)
- [Proposed route contract](docs/design/route-contract.md)
- [Layout composition spike](docs/design/layout-composition-spike.md)

The implementation should stay easy to inspect and change while these conventions are validated. Do not treat the experiment syntax as a published contract.
