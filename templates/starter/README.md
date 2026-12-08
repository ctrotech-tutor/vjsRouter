# {{PROJECT_NAME}}

A small, ready-to-edit multi-page site built with [vjsRouter](https://vjsrouter.vercel.app/). Pages are ordinary HTML; vjsRouter handles local development, route checks, and static builds.

## Start here

```sh
npm run dev
```

Open the local URL printed by vjsRouter. Edit `src/pages/index.html` to make the home page yours. Add another route by creating `src/pages/your-route/index.html`.

## Useful commands

```sh
npm run check  # Validate pages and routes
npm run dev    # Develop locally with automatic reload
npm run build  # Build static files into dist/
```

## Project map

- `src/pages/` — full HTML documents; each `index.html` becomes a route.
- `src/pages/_layout.html` — shared site shell and navigation.
- `src/pages/404.html` — custom not-found page.
- `public/` — files copied to the built site's root, including the logo and stylesheet.

See the [vjsRouter guides](https://vjsrouter.vercel.app/docs/) for routing, layouts, deployment, and configuration. This starter intentionally has no framework, JavaScript bundle, or build dependencies beyond vjsRouter.
