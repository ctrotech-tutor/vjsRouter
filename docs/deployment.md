# Deploy a vjsRouter site

A production build is a directory of static files. The host does not need vjsRouter, Node.js, or a running application process after the files have been built.

## Build and inspect the output

From the site root, run the CLI directly; npm script aliases are optional:

```sh
npx vjsrouter check
npx vjsrouter build
```

The output directory is `dist/` by default, or the directory selected by `outputDirectory` in `vjsrouter.config.json`. Inspect the generated files before deploying:

```text
dist/
├── index.html
├── 404.html
├── about/
│   └── index.html
└── assets/
    └── site.css
```

Each route is a directory index file. For example, `/about/` maps to `dist/about/index.html`. Public files are copied to the output root while preserving their relative paths. Upload the contents of the output directory—not the source tree—to your host.

## Configure a static host

Choose a host that can serve directory index files for clean URLs and lets you set the output/publish directory to the generated output. Configure the host's not-found document to use `404.html` if it supports that convention.

Hosts differ in their behavior for:

- `/about` versus `/about/` redirects;
- directory index resolution for direct deep-link requests;
- custom 404 pages and response status codes;
- caching and compression.

The vjsRouter development server redirects known non-canonical route aliases, but a static host may not. Do not add a catch-all SPA rewrite to `index.html`: vjsRouter is a multi-page static site, and a catch-all can conceal missing files or turn unknown routes into a 200 response. Test direct requests to the root, at least one nested route, its assets, slash behavior, and an unknown URL on the actual host.

## Deploy below a URL prefix

If the site is mounted at a path such as `https://example.test/manual/`, set `basePath` in `vjsrouter.config.json`:

```json
{
  "basePath": "/manual"
}
```

Then run `check` and `build` again and configure the host to serve the output directory at `/manual/`. The output tree stays relative (`dist/about/index.html`); vjsRouter prefixes supported root-relative links and CSS URLs with the configured path. See [base paths](design/base-path-contract.md) for rewriting rules and limitations.

## Keep hosting concerns separate

The vjsRouter documentation website is a separate Astro project deployed from the repository's `website/` directory to Vercel; its project setup is documented in the [website README](https://github.com/ctrotech-tutor/vjsRouter/blob/main/website/README.md). The docs site's successful Vercel deployment does not certify how Vercel—or any other provider—will route an arbitrary vjsRouter-generated site. Verify your own output and host settings directly.

## Pre-deploy checklist

- [ ] `npx vjsrouter check` succeeds.
- [ ] `npx vjsrouter build` succeeds and writes to the configured output directory.
- [ ] The host publishes that output directory, not the repository root.
- [ ] The host serves a nested directory index when its URL is loaded directly.
- [ ] Root-relative links work at the chosen base path.
- [ ] The host's 404 behavior is acceptable and returns the expected status.
- [ ] No SPA fallback is masking unknown paths or missing output files.

## See also

- [Configuration reference](design/configuration-contract.md)
- [Base-path contract](design/base-path-contract.md)
- [Troubleshooting](troubleshooting.md)
