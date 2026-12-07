# vjsRouter

An early experiment in making multi-page sites easier to organize with ordinary HTML. The initial direction is static-first: file-based page routes, a local server, and a static build, with no required browser-side router.

> **Status:** design and technical spikes are in progress. The product API and layout syntax are not final.

## Current development

Requires Node.js 22.18 or newer and npm. See the [getting-started guide](docs/getting-started.md) for a runnable site structure, local package installation, layout and route examples, development commands, and static deployment notes. The package is currently private and unreleased; the guide explains how to install a local tarball without publishing it.

```sh
npm install
npm test
npm run check
npm run build
npm run dev
```

The current scaffold is a working slice, not a stable release. By default it expects pages under `src/pages/`, public files under `public/`, and writes production output to `dist/`; see the [configuration contract](docs/design/configuration-contract.md) to change those directories or set a deployment prefix. `npm run build:tool` compiles the CLI; `npm run build` compiles it and builds this repository’s example site. During `npm run dev`, changes to pages and public files are detected automatically and open pages reload. If an edit makes the project invalid, the server reports the error and shows a temporary HTTP 503 page; it reloads when the project is valid again. The development-only reload client uses same-origin scripts and EventSource, so a page’s Content Security Policy must permit those. The watcher relies on Node.js filesystem notifications, whose behavior can vary by platform and filesystem. See [the design notes](docs/design/initial-product-brief.md) for scope, current decisions, and known limitations.

## Design status

- [Current project status and next steps](docs/design/project-status.md)
- [Initial product brief](docs/design/initial-product-brief.md)
- [Proposed route contract](docs/design/route-contract.md)
- [Project configuration contract](docs/design/configuration-contract.md)
- [Deployment base-path contract](docs/design/base-path-contract.md)
- [Synthetic performance benchmark and recorded baseline](docs/design/performance-benchmark.md)
- [Layout composition spike](docs/design/layout-composition-spike.md)

The implementation should stay easy to inspect and change while these conventions are validated. Do not treat the experiment syntax as a published contract.
