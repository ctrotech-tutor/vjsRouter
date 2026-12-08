# CLI reference

> **Release status:** `vjsrouter init` is in the `0.2.0` release candidate; it is not available in the currently published `vjsrouter@0.1.0`. After `0.2.0` is published, install it with `npx vjsrouter@0.2.0`. Until then, use the manual installation steps in [Getting started](getting-started.md#install-into-an-existing-site-manually).

The `vjsrouter` executable runs from the current working directory. For a new site, start with [`vjsrouter init`](getting-started.md#start-a-new-site): it creates the starter files, adds the local dependency and familiar npm scripts, and installs dependencies unless you pass `--no-install`.

## Commands

| Command | What it does | Writes production output? |
| --- | --- | --- |
| `vjsrouter init [directory]` | Create the built-in starter site. The directory defaults to the current working directory. | No |
| `vjsrouter dev` | Check the project, start the local development server, and watch page and public files. | No |
| `vjsrouter check` | Discover routes and assets, validate configuration, and check page/layout documents. | No |
| `vjsrouter build` | Validate and write the static site to the configured output directory. | Yes |
| `vjsrouter help` | Print command usage. | No |
| `vjsrouter --version` | Print the installed package version. `-v` and `version` are also accepted. | No |

## Create a starter site

Run this from the parent directory where you want the new site:

```sh
npx vjsrouter@0.2.0 init my-site
```

The starter is intentionally framework-free and generic—not a portfolio or a framework clone. It includes a welcome page, an About route, a shared HTML layout, a custom 404 page, a local logo and stylesheet, a README, npm scripts, and a `vjsrouter` development dependency. vjsRouter runs `npm install` for you, then prints the next commands. Edit the starter to make it your own.

Options are deliberately small:

```sh
npx vjsrouter@0.2.0 init .                    # Initialize the current empty directory
npx vjsrouter@0.2.0 init my-site --no-install # Write files without installing dependencies
```

The target must be new or empty; an existing `.git` directory is preserved. vjsRouter refuses to overwrite other files. With `--no-install`, run `npm install` in the generated project before using its npm scripts. If installation fails, the generated files are kept so you can retry `npm install` yourself. There is one built-in starter and no template chooser or framework options in this release.

## Use vjsRouter in an existing site

Install it in the site directory:

```sh
npm install --save-dev vjsrouter
```

Then run the CLI directly:

```sh
npx vjsrouter check
npx vjsrouter dev
npx vjsrouter build
```

You can add equivalent `check`, `dev`, and `build` entries to your existing `package.json` if you prefer `npm run check`, `npm run dev`, and `npm run build`. Those aliases are optional; vjsRouter does not require you to add them.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | TCP port for `dev`. It must be an integer from `0` to `65535`. Port `0` asks the operating system to choose an available port; the chosen port is printed when the server starts. |
| `VJS_HOST` | `127.0.0.1` | Address for `dev` to bind. Keep the default for local-only access. Use `0.0.0.0` only when you intentionally need access from another device or a container/preview network. |

PowerShell examples:

```powershell
$env:PORT = '4173'
$env:VJS_HOST = '127.0.0.1'
npm run dev
```

Remove a variable from the current PowerShell session with `Remove-Item Env:PORT` or `Remove-Item Env:VJS_HOST`.

## Exit behavior

`init`, `check`, and `build` exit with a non-zero status when arguments, target directories, configuration, or site inputs are invalid. Human-readable errors go to stderr, while help and successful summaries go to stdout. `init` never overwrites files and keeps generated files if dependency installation fails. The internal diagnostic codes are implementation details, not a supported machine-readable output format.

## See also

- [Getting started](getting-started.md)
- [Project model](project-model.md)
- [Development server behavior](development-server.md)
- [Troubleshooting](troubleshooting.md)
