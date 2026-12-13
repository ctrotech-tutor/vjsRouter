# vjsRouter documentation site

This Astro site is the public field guide for vjsRouter. It renders the maintained Markdown guides from `../docs`, so product behavior is documented once and reused in the site and npm package. The public guide deliberately excludes internal project-status notes, benchmarks, and design spikes.

## Local development and verification

Use Node.js **22.23.4 or newer** for the docs toolchain (the vjsRouter CLI itself supports Node.js 22.18+).

```sh
npm ci
npm run check
npm run build
npm run verify:base -- --base=/
npm run verify:base -- --base=/vjsRouter
npm audit
```

`check` validates the Astro/content project. `build` creates the static site in `dist/`. Each base-path verification builds the site and checks every expected route, same-site page/asset link, generated sitemap, robots file, Tailwind output, and bundled font URL. The `/vjsRouter` pass protects the site's supported non-root build mode.

For local work, run `npm run dev`. The dev server binds to `0.0.0.0` for the preview environment. Vite's host check is open only for this static documentation project; it has no API or private data.

## Production project

The dedicated Vercel project `vjsrouter` serves <https://vjsrouter.vercel.app/>. Its production project settings are:

- **Root Directory:** `website`
- **Include files outside the Root Directory:** enabled, because the content loader reads `../docs`
- **Framework Preset:** Astro
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Node.js:** 22.x or newer, at least 22.23.4
- **Production Branch:** `main`
- **Canonical site URL:** `https://vjsrouter.vercel.app/`

`website/vercel.json` pins Astro's `dist` output. The project must keep `website` as its root so Vercel uses this configuration and can read the guides outside that root. The separate `vjsrouter-preview` project is not used for the public documentation site.

The production home, docs index, and getting-started route were verified after deployment. The site also emits a `404.html`, `robots.txt`, and a sitemap containing the home page, docs index, and every public guide.

## Deployment workflow and current setting

Vercel's automatic Git deployment creation is currently disabled for this project. A push or merge to `main` may therefore **not** create a new deployment. Until that setting is enabled, deploy documentation updates manually after they land on `main`:

1. Pull the merged `main` commit and run the local checks above.
2. From the Vercel-linked `website` project, start a Production deployment with the authenticated Vercel dashboard or CLI.
3. Confirm the deployment is Ready and verify `/`, `/docs/`, a recently changed guide, the sitemap, robots file, and a deliberately missing path on `https://vjsrouter.vercel.app/`. Check that the home release banner and footer match the root `package.json` version; the base-path verification script enforces this for local builds.

Do not promote an unreviewed Preview build to Production. Keep `DOCS_BASE=/` and `DOCS_SITE=https://vjsrouter.vercel.app` for the public deployment. `DOCS_BASE` is overridden in the isolated base-path checks; `DOCS_SITE` can be changed only when the canonical production domain changes.
