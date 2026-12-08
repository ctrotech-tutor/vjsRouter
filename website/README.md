# vjsRouter field guide website

Astro 6 static site with Tailwind CSS v4 through the official Vite plugin. It consumes the maintained Markdown guides from `../docs` through Astro's filesystem content loader, so the site does not maintain a second copy of behavior contracts.

## Requirements and commands

- Node.js 22.23.4+ (Astro 7 requirement; the CLI itself supports Node.js 22.18+)
- `npm ci`
- `npm run check`
- `npm run build`
- `npm run dev`

The local development server binds `0.0.0.0` for preview hosting. Vite's host check is intentionally open only in this documentation site's dev server; it serves static local docs and has no API secrets.

## Base paths

The default `DOCS_BASE=/vjsRouter` reflects a GitHub Pages project site. The config normalizes the value and applies Astro's `base`, while links are emitted from Astro's `BASE_URL`; static font URLs and the favicon are also built through Vite/Astro. For an origin-root deployment, set `DOCS_BASE=/`. Build both variants to verify all routes and assets:

```sh
DOCS_BASE=/vjsRouter npm run build
DOCS_BASE=/ npm run build
```

Deploy the contents of `dist/` to a matching base path. This repository does not yet enable Pages or deploy the site.
