# vjsRouter field guide website

Astro 7 static site with Tailwind CSS v4 through the official Vite plugin. It consumes the maintained Markdown guides from `../docs` through Astro's filesystem content loader, so the site does not maintain a second copy of behavior contracts.

## Requirements and local checks

- Node.js 22.23.4 or newer (Astro requirement; the vjsRouter CLI itself supports Node.js 22.18+)
- `npm ci`
- `npm run check`
- `npm run build`
- `npm run dev`

The local development server binds `0.0.0.0` for preview hosting. Vite's host check is intentionally open only in this documentation site's dev server; it serves static local docs and has no API secrets.

## Deploy to Vercel

The intended production docs URL is `https://vjsrouter.vercel.app/`. Connect the repository `ctrotech-tutor/vjsRouter` to a Vercel project dedicated to this docs site; do not repurpose the existing `vjsrouter-preview` project. Configure:

- **Root Directory:** `website` (the checked-in `website/vercel.json` assumes this project root)
- **Include files outside the Root Directory:** enabled; the Astro content loader reads maintained guides from `../docs`
- **Framework Preset:** Astro
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Node.js Version:** 22.x or newer (at least 22.23.4)
- **Production Branch:** `main`
- **Domain:** `vjsrouter.vercel.app`

The `website/vercel.json` file pins the Astro framework, install/build/dev commands, and `dist` as the output directory. This matters because Vercel's generic default may publish `public/` (which only contains the favicon) rather than Astro's generated `dist/`, resulting in Vercel's `404 NOT_FOUND` page for routes such as `/docs/getting-started/`. Keep the project root set to `website` so Vercel reads this config.

The Astro config defaults to `DOCS_BASE=/` and uses `https://vjsrouter.vercel.app` as the canonical site URL. Leave those defaults for the Vercel production project. If Vercel assigns a different domain, set `DOCS_SITE` to that canonical origin. `DOCS_BASE` remains available for isolated base-path tests and non-root deployments.

Once the project is connected and the domain is assigned, enable Git deployments in the Vercel project's **Settings → Git** so pushes to `main` publish new Production builds (and branch pushes can create Previews). Until that is enabled, redeploy `main` manually after docs changes. Check `/`, `/docs/`, `/docs/getting-started/`, and a missing route after deployment.

## Base-path checks

The verification script builds both the Vercel root path and the previously supported `/vjsRouter` project path. This ensures links, fonts, favicon, and generated Tailwind assets stay correct if a non-root host is needed:

```sh
npm run check
npm run verify:base -- --base=/
npm run verify:base -- --base=/vjsRouter
```
