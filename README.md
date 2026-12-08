# vjsRouter

A static-first tool for organizing ordinary HTML sites: file-based page routes, a local development server, and static builds, with no required browser-side router.

> **Release:** `vjsrouter@0.1.0` is published on npm. The `0.2.0` release candidate adds the `init` scaffolder and the complete guide set, but has not been published yet. The original npm tarball does not include the initializer or six newer guides on the [documentation site](https://vjsrouter.vercel.app/).

## Use vjsRouter

Requires Node.js 22.18 or newer and npm. Once `0.2.0` is published, create a ready-to-run generic HTML site with:

```sh
npx vjsrouter@0.2.0 init my-site
cd my-site
npm run dev
```

The starter includes the local dependency, npm scripts, shared layout, logo, stylesheet, and example routes. It is intentionally framework-free and is not a portfolio template. Until `0.2.0` is published, the current `0.1.0` can be installed into an existing site with `npm install --save-dev vjsrouter`, then run with `npx vjsrouter dev`; npm scripts are optional. See the [getting-started guide](docs/getting-started.md) for the complete workflow.

## Develop this repository

```sh
npm ci
npm test
npm run check
npm run build
```

The example site in this repository expects pages under `src/pages/`, public files under `public/`, and writes production output to `dist/`. See the [configuration contract](docs/design/configuration-contract.md) to change those directories or set a deployment prefix. `npm run build:tool` compiles the CLI; `npm run build` compiles it and builds the example site. During `npm run dev`, page and public-file changes are detected automatically and open pages reload. Invalid edits pause serving with an HTTP 503 until the project is valid again. The development-only reload client uses same-origin scripts and EventSource, so a page's Content Security Policy must permit those. Filesystem watcher behavior can vary by platform and filesystem.

## Documentation

- [Getting started](docs/getting-started.md)
- [Project model](docs/project-model.md)
- [CLI reference](docs/cli-reference.md)
- [Layouts and HTML](docs/layouts-and-html.md)
- [Development server](docs/development-server.md)
- [Deployment](docs/deployment.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Route contract](docs/design/route-contract.md)
- [Project configuration](docs/design/configuration-contract.md)
- [Deployment base paths](docs/design/base-path-contract.md)

The repository also contains internal status, design, and performance notes; they are not part of the public documentation or npm package.
