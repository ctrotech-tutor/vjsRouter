# Troubleshooting

Start with the command's terminal output. `check` and `build` stop at invalid project input and identify the relevant file or setting; the development server prints update errors in the terminal while it recovers.

## Installation and version

### `npm install vjsrouter` says the package cannot be found

The latest vjsRouter release is published on npm. If installation returns a registry 404, check that npm is using the public registry (`npm config get registry`) and retry against `https://registry.npmjs.org/`. For source changes newer than the published version, use the local-tarball workflow in [Getting started](getting-started.md#test-unreleased-source-changes-from-a-local-tarball).

### `vjsrouter init` is not recognized

The `init` command is not available in older installations. Update the project dependency with `npm install --save-dev vjsrouter@latest`, or use `npx vjsrouter@latest init` to create a new site.

### The initializer says the target directory is not empty

`init` refuses to replace existing files. Use a new directory, or move existing files somewhere safe before retrying. An existing `.git` directory is preserved and is the only pre-existing entry the initializer accepts.

### `npm install` fails after scaffolding

The generated files are left in place. Check the install error and registry/network settings, then run `npm install` from the generated project directory; no need to scaffold again.

### `vjsrouter` is not recognized

Install the package in the site project and run it through an npm script or `npm exec`:

```sh
npm install --save-dev vjsrouter
npm exec -- vjsrouter --version
```

For project scripts, use `npm run dev`, `npm run check`, and `npm run build`. These add the project's local `node_modules/.bin` directory to `PATH`.

## Project validation

### The pages directory is missing or the root route is missing

Check that `pagesDirectory` points to the intended relative directory and that it contains `index.html`. The root page is required. With no config file, the expected path is `src/pages/index.html`.

### A page is rejected as incomplete HTML

A route page must be a full document with `<!doctype html>`, `<html>`, `<head>`, and `<body>`; a fragment such as `<h1>Hello</h1>` is not a route page. Without a shared layout, it needs exactly one `<title>` in `<head>`. With a layout, the composed document needs exactly one title: each input may have at most one, and the layout title is used if the page has none. See [HTML and layouts](layouts-and-html.md).

### A page file does not create a route

Only files named `index.html` under the pages directory create routes. For example, use `src/pages/guides/first-steps/index.html` for `/guides/first-steps/`. Route directories must use lower-case ASCII letters and digits separated by single hyphens; uppercase, spaces, dots, underscores, Unicode, and malformed hyphens are rejected.

### The layout is rejected

Check that `_layout.html` is directly inside the pages directory and that it is a complete document. It must contain exactly one `<!-- vjs:head -->` in `<head>` and one `<!-- vjs:content -->` in `<body>`. Check for duplicate or unknown `vjs:` markers and conflicting charset/viewport metadata.

### Configuration is rejected

`vjsrouter.config.json` must be a JSON object containing only supported settings: `pagesDirectory`, `publicDirectory`, `outputDirectory`, and `basePath`. Directory paths must be non-empty and relative to the project root; configured directories must not overlap one another or protected locations. See the [configuration reference](design/configuration-contract.md).

## Development server

### The server cannot listen on the requested port

Choose a free port with `PORT`, for example `PORT=4173 npx vjsrouter dev`. Confirm another process is not already using the address. `PORT` must be an integer from `0` through `65535`; port `0` selects an available port.

### Another device or preview cannot connect

The server binds to `127.0.0.1` by default, which is local-only. Set `VJS_HOST=0.0.0.0` only when remote access is intended, then connect through the address or preview proxy that owns the route to the process. Binding to all interfaces exposes the dev server to reachable networks.

### The page works but does not reload

Check the server terminal for a rejected edit and confirm the browser is on the printed URL. Strict Content Security Policy can block the development script or EventSource; allow those same-origin resources for local development. Watch behavior may also be limited on network-mounted or synchronized filesystems.

## Build and deployment

### The build succeeds but a nested URL returns 404

Confirm the host publishes the output directory (`dist/` by default), not the repository root, and that it serves directory index files for direct deep links. Test a nested route from a fresh browser request. Host configuration is separate from vjsRouter; see [Deploy a site](deployment.md).

### Links or assets break below a path prefix

The configured `basePath` must match the exact mount path on the host, such as `/manual/`. Rebuild after changing it, then deploy the new output under that same prefix. Root-relative URLs created dynamically by JavaScript and other unsupported contexts are not rewritten automatically; see [Base-path behavior](design/base-path-contract.md).

### A build lock is reported

First make sure no vjsRouter build is still running. Inspect the recorded paths with `npx vjsrouter recover`. If the configured output is missing and the previous-output backup is present, restore it with `npx vjsrouter recover --restore-previous --confirm-no-build`. If the current output exists and you have verified it is the one to keep, use `npx vjsrouter recover --keep-current --confirm-no-build` to archive the lock metadata. Both actions preserve staging and backup trees. Do not remove recovery files until you have verified the output you need; ambiguous or malformed metadata is refused for manual inspection.

## Still stuck?

Re-run `vjsrouter check`, copy the first complete error message from the terminal, and include the Node.js version, operating system, and a small reproduction. Do not include access tokens, private project data, or secrets in an issue.

- [CLI reference](cli-reference.md)
- [Configuration reference](design/configuration-contract.md)
- [GitHub issues](https://github.com/ctrotech-tutor/vjsRouter/issues)
