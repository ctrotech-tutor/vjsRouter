# Getting started

This guide builds a small multi-page site from complete HTML documents. Pages work as ordinary document navigations; vjsRouter discovers their routes, composes one optional shared layout, serves them locally, and writes static files for deployment.

> **Availability:** vjsRouter is currently an unreleased private package. It is not available through `npm install vjsrouter` from the public npm registry. The steps below show how to install the local tarball when you have access to this repository. They do not publish the package.

## Requirements

- Node.js 22.18 or newer
- npm
- A checkout of this repository and permission to use its local package tarball

## Build and install the local package

In the cloned vjsRouter repository, install the development dependencies and pack the files that a consumer installs. The `prepack` lifecycle builds the CLI before creating the tarball, so a separate `npm run build:tool` step is not required:

```sh
npm ci
mkdir -p ../vjsrouter-package
npm pack --pack-destination ../vjsrouter-package
```

The package directory is placed beside the clone so a sibling site can install it. The generated file is currently named `vjsrouter-0.1.0.tgz`; use the filename printed by `npm pack` if the version changes. The folder commands below use POSIX shell syntax. In PowerShell, create the package directory with `New-Item -ItemType Directory -Force ../vjsrouter-package | Out-Null` instead of `mkdir -p`.

Create a site directory beside both `vjsRouter/` and `vjsrouter-package/`, then initialize it and install the tarball. For example, if the site directory is named `field-notes` (in PowerShell, use `New-Item -ItemType Directory field-notes` followed by `Set-Location field-notes` instead of `mkdir` and `cd`):

```sh
mkdir field-notes
cd field-notes
npm init -y
npm install --save-dev ../vjsrouter-package/vjsrouter-0.1.0.tgz
```

Add scripts to the site's `package.json` so the commands are easy to remember:

```sh
npm pkg set "scripts.dev=vjsrouter dev" "scripts.check=vjsrouter check" "scripts.build=vjsrouter build"
```

To confirm which local package version the site resolves, run `npm exec -- vjsrouter --version` from the site directory.

The resulting workspace has three sibling directories:

```text
workspace/
├── vjsRouter/          # this repository
├── vjsrouter-package/  # local npm tarball
└── field-notes/        # your site
```

If your directories are arranged differently, adjust the tarball path passed to `npm install`.

## Create the pages

From the site directory, create this structure:

```text
field-notes/
├── package.json
├── public/
│   └── assets/
│       └── site.css
└── src/
    └── pages/
        ├── _layout.html
        ├── 404.html
        ├── index.html
        └── about/
            └── index.html
```

Each page is a complete HTML document. A page named `index.html` maps to its containing directory URL: the root page is `/`, and `about/index.html` is `/about/`. Route folders use lower-case ASCII letters and digits separated by single hyphens, such as `field-notes/`; every route page must be named `index.html`.

### `src/pages/_layout.html`

The optional project-wide layout is also a complete HTML document. Its two comment slots mark where the page's head additions and body content are inserted.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Field Notes</title>
  <link rel="stylesheet" href="/assets/site.css">
  <!-- vjs:head -->
</head>
<body>
  <header class="site-header">
    <a href="/">Field Notes</a>
    <nav aria-label="Main navigation">
      <a href="/">Home</a>
      <a href="/about/">About</a>
    </nav>
  </header>
  <main class="site-content"><!-- vjs:content --></main>
  <footer class="site-footer">Written with ordinary HTML.</footer>
</body>
</html>
```

### `src/pages/index.html`

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Home | Field Notes</title>
  <meta name="description" content="A small site made with ordinary HTML.">
</head>
<body>
  <h1>A small site, with clear routes</h1>
  <p>Pages stay complete HTML documents while the shared layout keeps site navigation consistent.</p>
  <p><a href="/about/">Read about this site</a></p>
</body>
</html>
```

### `src/pages/about/index.html`

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>About | Field Notes</title>
  <meta name="description" content="Why this small site exists.">
</head>
<body>
  <h1>About this site</h1>
  <p>The source file at <code>src/pages/about/index.html</code> becomes <code>/about/</code>.</p>
  <p><a href="/">Return home</a></p>
</body>
</html>
```

### `src/pages/404.html`

This optional page is used as the site's not-found document by hosts that support a static `404.html` convention. If you omit it, vjsRouter creates a basic not-found page in the build output.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page not found | Field Notes</title>
</head>
<body>
  <h1>We couldn’t find that page</h1>
  <p>Check the address or <a href="/">return home</a>.</p>
</body>
</html>
```

### `public/assets/site.css`

```css
* {
  box-sizing: border-box;
}

body {
  max-width: 52rem;
  margin: 0 auto;
  padding: 0 1.25rem;
  color: #20242a;
  font: 1rem/1.6 system-ui, sans-serif;
}

a {
  color: #075985;
}

.site-header,
.site-footer {
  padding: 1.25rem 0;
  border-bottom: 1px solid #d5dbe1;
}

.site-header nav {
  display: flex;
  gap: 1rem;
  margin-top: 0.5rem;
}

.site-content {
  min-height: 55vh;
  padding: 2rem 0;
}

.site-footer {
  border-top: 1px solid #d5dbe1;
  border-bottom: 0;
  color: #5b6570;
}
```

## Check, develop, and build

Run these commands from the site directory:

```sh
npm run check
npm run dev
npm run build
```

- `check` validates the page tree, HTML documents, layout, and configuration without writing the production site.
- `dev` starts a local server (by default at `http://localhost:3000/`) and watches page and public files. Press Ctrl+C to stop it. If an edit makes the project invalid, requests pause with a temporary error page until the files are valid again. The development reload client uses same-origin scripts and EventSource; a page's Content Security Policy must allow them.
- `build` creates `dist/`. The home page is `dist/index.html`, the about page is `dist/about/index.html`, the custom not-found document is `dist/404.html`, and public assets are copied under `dist/`.

Open `/` and `/about/` in the local server. The links use normal browser navigation; no client-side router is required. On a static host that supports directory indexes, the corresponding built pages are available at `/` and `/about/`.

### Diagnosing common project errors

`check` and `build` exit nonzero when the project is invalid and print the actionable message to stderr. Common examples:

| Message excerpt | What to check |
| --- | --- |
| `Pages directory not found: … Create …/index.html to get started.` | Confirm `pagesDirectory` points at the intended source tree and add its root `index.html`. |
| `Invalid page … must be a complete HTML document with a doctype, <html>, <head>, and <body>.` | Make the page a complete document rather than an HTML fragment. Each page also needs exactly one `<title>`. |
| `vjsrouter.config.json: "basePath" segments must use lower-case ASCII letters and digits…` | Use a URL prefix such as `/manual/`; do not put a host name, query, fragment, percent escape, or uppercase segment in `basePath`. |
| `A build for … is already running or left an interrupted lock…` | First confirm no build is active. If a build was interrupted, follow the recovery instructions in the [configuration reference](design/configuration-contract.md) before removing the lock; never delete it while a build may still be running. |

The CLI intentionally prints concise human messages rather than internal diagnostic codes. The codes and context are implementation details, not a programmatic API.

## Optional: deploy below a host path

By default, the generated site assumes it is mounted at the host root. If you plan to serve it under a path such as `https://example.test/manual/`, create `vjsrouter.config.json` in the site root:

### `vjsrouter.config.json`

```json
{
  "pagesDirectory": "src/pages",
  "publicDirectory": "public",
  "outputDirectory": "dist",
  "basePath": "/manual"
}
```

The configured base path is normalized with a trailing slash. vjsRouter prefixes supported root-relative URLs in HTML and CSS; for example, `/about/` becomes `/manual/about/`, and `/assets/site.css` becomes `/manual/assets/site.css`. The files in `dist/` keep the same relative structure. Configure the host to mount that output tree at `/manual/`; do not copy it to the host root and expect the prefixed links to work.

After adding the configuration, run `npm run check` and `npm run build` again. Test the deployed home page, a nested page loaded directly, its CSS and other assets, slash behavior, and a missing URL. Static hosts differ in how they map directory indexes, redirects, and `404.html`; vjsRouter's reference mount test does not certify a particular provider. Real-provider behavior is still being verified.

## Where to go next

- [Project configuration reference](design/configuration-contract.md)
- [Route behavior and path rules](design/route-contract.md)
- [Base-path behavior](design/base-path-contract.md)
- [Current implementation status and known limitations](design/project-status.md)

The project currently supports concrete pages, one optional project-wide layout, static output, and a local development server. Dynamic or catch-all routes, aliases, per-page layouts, client-side navigation, server/API features, and framework integrations are intentionally outside this first slice.
