# vjsRouter

A static-first tool for organizing ordinary HTML sites: file-based page routes, a local development server, and static builds, with no required browser-side router.

> **Release:** `vjsrouter@0.1.0` is published on npm. This is the initial pre-1.0 release; consult the contracts below for current routing and configuration behavior. The complete, current guide set is on the [documentation site](https://vjsrouter.vercel.app/); the original npm tarball does not yet bundle the six newer guides added there.

## Use vjsRouter

Requires Node.js 22.18 or newer and npm. Install it in your site and follow the [getting-started guide](docs/getting-started.md) for a runnable project, layout and route examples, development commands, and deployment notes:

```sh
npm install --save-dev vjsrouter
npm pkg set "scripts.dev=vjsrouter dev" "scripts.check=vjsrouter check" "scripts.build=vjsrouter build"
npm run dev
```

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
