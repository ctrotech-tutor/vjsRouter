# How vjsRouter works

vjsRouter turns a directory of complete HTML documents into clean, static URLs. It does not add a browser-side router or require a component framework.

## The project shape

A default project has three important directories:

```text
my-site/
├── public/             # Files copied to the output root
│   └── assets/
├── src/
│   └── pages/          # One index.html for each route
│       ├── index.html
│       └── about/
│           └── index.html
└── vjsrouter.config.json  # Optional
```

The path is the route: `src/pages/about/index.html` becomes `/about/`. A single project-wide layout and a custom not-found page can live beside the root page as `_layout.html` and `404.html`.

## The three commands

```sh
vjsrouter check  # Validate the project without writing a production build
vjsrouter dev    # Serve it locally and watch for edits
vjsrouter build  # Generate static files in dist/
```

All three read the same project configuration and discover the same route table. That keeps the development server and the build aligned. `build` writes ordinary HTML and asset files; production does not need the vjsRouter server or a Node.js runtime.

## What it is—and is not

vjsRouter is a small static-site tool for people who want to organize multi-page sites with ordinary HTML. It provides route discovery, optional shared document composition, local development feedback, and static output.

It is not a single-page application router. Links perform normal browser navigation, and pages remain complete HTML documents. The supported CLI does not provide dynamic route parameters, catch-all routes, route aliases, nested or per-page layouts, server rendering, API endpoints, authentication, or a plugin system. The separate optional browser layout runtime is experimental and does not add route interception; see the [browser runtime guide](browser-runtime.md).

## Useful next steps

- [Build your first site](getting-started.md)
- [Route and URL rules](design/route-contract.md)
- [Configure project directories and base paths](design/configuration-contract.md)
- [Deploy the generated files](deployment.md)
- [CLI reference](cli-reference.md)
