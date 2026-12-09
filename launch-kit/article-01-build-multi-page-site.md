# Build a small multi-page site from ordinary HTML files

**Deck:** vjsRouter gives a folder of complete HTML pages clean URLs, a local development server, and a static build. Here’s a small site, from the first command to the generated files.

**Status:** draft for technical and author review. Commands below were checked against the published `vjsrouter@0.2.0` package on Node.js 22.22.3 and npm 10.9.8. Last checked: 6 December 2026.

---

A page is still a page. You write a complete HTML document, save it in a route-shaped folder, and link to it with an ordinary `<a>` element. vjsRouter discovers the pages, serves them while you work, and creates static files for deployment.

There’s no browser-side router deciding what to display after a click. The browser follows the link and requests the next document, as it normally does. If that’s the kind of site you want to make, the workflow is intentionally small.

I started looking for this kind of workflow while building websites on my phone. At first I was writing regular HTML, CSS, and JavaScript in WebCode and using its preview button. The trouble came when a site needed several pages: I was copying the same layout between files, or writing routing myself, and keeping everything consistent became tedious.

I tried React from Termux because I was curious about frameworks, and I liked React. But on my Gionee F205, the work meant moving between an editor, Termux for installing packages and keeping the dev server running, and a browser for the preview. I also ended up using SPCK for the editing features I wanted. The phone could run parts of that setup, but keeping several apps open used memory and made quick experiments harder. That was a constraint of my setup, not a verdict on React.

So I tried to bring some of the structure I liked to ordinary HTML: pages organized as files, routes that followed that structure, and a shared layout. The first version was a small tool I could reuse in my own projects. I later set it aside, then rebuilt vjsRouter in TypeScript when I realized other people starting on phones might run into similar friction. That’s the reason for this workflow. It isn’t a promise that the current package runs on every phone, or that it replaces React when a project needs a framework.

In this guide, we’ll scaffold a starter, add a `/notes/` page, check the project, and build it. The result is a handful of HTML and asset files, not a running production application.

## What you need

- Node.js 22.18 or newer
- npm
- A terminal

Check your Node version with:

```sh
node --version
```

If you’re on an older Node version, update it before continuing. The current published package declares Node.js 22.18.0 as its minimum.

## 1. Create the site

From the directory where you keep projects, run:

```sh
npx vjsrouter@latest init my-site
```

The `init` command creates `my-site`, writes a generic starter, and installs its dependencies. It also prints the next commands to run. The starter isn’t a portfolio template or a framework project; it gives you a home page and About page that you can change.

Move into the new site:

```sh
cd my-site
```

The generated project looks like this (the lockfile appears when npm installs the dependencies):

```text
my-site/
├── package.json
├── package-lock.json
├── README.md
├── public/
│   └── assets/
│       ├── logo.svg
│       └── site.css
└── src/
    └── pages/
        ├── 404.html
        ├── _layout.html
        ├── index.html
        └── about/
            └── index.html
```

The names have jobs, but there’s not much ceremony. `src/pages/` holds the page documents. `public/` holds files that should be copied into the built site. `_layout.html` is the optional shared shell, and `404.html` is a custom not-found page. The starter also includes `check`, `dev`, and `build` npm scripts.

## 2. Run it locally

Start the local server:

```sh
npm run dev
```

vjsRouter prints the local address and watches the page and public directories. Open the printed URL in a browser; you should see the starter’s home page. Change its text in `src/pages/index.html`, save, and the development browser reloads after the valid edit is picked up.

The server is a development convenience. It checks the project and gives you a quick way to see edits; it isn’t what you deploy. Leave it running while you work, and use another terminal for the next steps. You can stop it with Ctrl+C when you’re ready.

## 3. Add a page by adding a file

Create a directory for the new route and a file named `index.html` inside it:

```sh
mkdir -p src/pages/notes
```

In PowerShell, the equivalent is:

```powershell
New-Item -ItemType Directory -Force src/pages/notes
```

Now create `src/pages/notes/index.html`:

```html
<!doctype html>
<html lang="en">
<head>
  <title>Notes | My Site</title>
  <meta name="description" content="Notes from the field.">
</head>
<body>
  <section class="container">
    <p class="eyebrow">A new route</p>
    <h1>Notes from the field</h1>
    <p>This page lives at <code>src/pages/notes/index.html</code>.</p>
    <p><a href="/">Back home</a></p>
  </section>
</body>
</html>
```

This is a complete HTML document, including its own `<html>`, `<head>`, and `<body>`. The starter’s shared layout composes the page with its site shell using the vjsRouter comment slots already present in `_layout.html`. You don’t put a partial fragment in place of the whole document.

The file path determines the route:

```text
src/pages/notes/index.html  →  /notes/
```

Likewise, `src/pages/about/index.html` maps to `/about/`, while `src/pages/index.html` maps to `/`. Route pages use the filename `index.html`; route folder names follow the documented lowercase letters-and-digits convention, with single hyphens between words.

If you want the new page in the site navigation, edit `src/pages/_layout.html` and add a normal link alongside the existing Home and About links:

```html
<nav class="site-nav" aria-label="Main navigation">
  <a href="/">Home</a>
  <a href="/about/">About</a>
  <a href="/notes/">Notes</a>
</nav>
```

The navigation is just HTML. Clicking “Notes” requests `/notes/`; no JavaScript route table or client-side navigation setup is needed.

## 4. Check the pages, then build

Stop the dev server if it’s still running. In the site directory, run:

```sh
npm run check
npm run build
```

`check` validates the routes and page documents without writing the production site. `build` validates and writes the generated files to `dist/` by default. If either command finds an invalid page or configuration, it exits with an error and prints a message to help locate the problem.

With the new page in place, the build has this shape:

```text
dist/
├── 404.html
├── index.html
├── about/
│   └── index.html
├── notes/
│   └── index.html
└── assets/
    ├── logo.svg
    └── site.css
```

The mapping survives the build: `dist/notes/index.html` is served at `/notes/` by a static host that supports directory index files. Public assets are copied into `dist/` at their corresponding paths. In the clean-package smoke test for this draft, adding the Notes route changed the check summary to three routes and two public files; the build included `dist/notes/index.html`, and the local development server returned HTTP 200 for `/notes/`.

That’s the hand-off point. Deploy the contents of `dist/` to a static host configured to serve directory indexes. The production site does not need the vjsRouter server or a Node.js runtime. Host behavior still matters: test a direct request to a nested URL, its assets, trailing-slash handling, and an unknown URL after deployment. Static hosts differ in how they resolve these.

## What this approach covers, and what it doesn’t

This setup is useful when you want a small multi-page site, prefer writing complete HTML documents, and want the source folders to correspond plainly to the URLs. The built files are ordinary static output, and links use normal browser navigation.

It isn’t an SPA router, and it won’t turn an application that needs dynamic route parameters, server-side rendering, API endpoints, or authentication into that kind of system. The current release also has defined limits around route aliases, catch-all routes, and nested or per-page layouts. If you need those behaviors, check the current route documentation before choosing the tool; they’re not hidden switches in this starter.

That’s a useful constraint, not a universal recommendation. If your site needs a framework or server features, use a tool designed for that. If complete HTML pages and a static deployment fit, you can start with the files you already know how to read.

## Try it, then make it yours

The shortest path is:

```sh
npx vjsrouter@latest init my-site
cd my-site
npm run dev
```

Then add a route, run `npm run check` and `npm run build`, and inspect `dist/`. For exact route, layout, and deployment behavior, see the [getting-started guide](https://vjsrouter.vercel.app/docs/getting-started/) and [deployment guide](https://vjsrouter.vercel.app/docs/deployment/). If you try the workflow, I’d like to know which step needed more explanation, or what you expected the tool to do that it doesn’t yet.

---

## Editorial / maintainer review before publication

- The opening now uses the maintainer’s supplied phone-development story. Review it for voice and factual nuance; no additional personal scenes have been invented.
- Confirm the article’s eventual canonical URL and image/social preview in the project website before sharing it elsewhere.
- Re-run the commands against the npm version that is current on publication day. This draft was checked against v0.2.0 on 6 December 2026.
- Consider adding a real screenshot of the running starter after the maintainer chooses a final project name and page copy; the diagram graphic in the launch kit can accompany the article meanwhile.
