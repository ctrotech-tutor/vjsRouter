# CLI reference

> **Current release:** `vjsrouter@0.4.0` is published on npm and includes `init`, the built-in starter, and `recover`. Use `vjsrouter@latest` to run it.

The `vjsrouter` executable runs from the current working directory. For a new site, start with [`vjsrouter init`](getting-started.md#start-a-new-site-with-the-scaffolder): it creates the starter files, adds the local dependency and familiar npm scripts, and installs dependencies unless you pass `--no-install`.

## Commands

| Command | What it does | Writes production output? |
| --- | --- | --- |
| `vjsrouter init [directory]` | Create the built-in starter site. The directory defaults to the current working directory. | No |
| `vjsrouter dev` | Check the project, start the local development server, and watch page and public files. | No |
| `vjsrouter check` | Discover routes and assets, validate configuration, and check page/layout documents. | No |
| `vjsrouter build` | Validate and write the static site to the configured output directory. | Yes |
| `vjsrouter recover` | Inspect or safely recover an interrupted build lock. Mutations require explicit confirmation that no build is active. | No |
| `vjsrouter help` | Print command usage. | No |
| `vjsrouter --version` | Print the installed package version. `-v` and `version` are also accepted. | No |

## Create a starter site

Run this from the parent directory where you want the new site:

```sh
npx vjsrouter@latest init my-site
```

The starter is intentionally framework-free and generic—not a portfolio or a framework clone. It includes a welcome page, an About route, a shared HTML layout, a custom 404 page, a local logo and stylesheet, a README, npm scripts, and a `vjsrouter` development dependency. vjsRouter runs `npm install` for you, then prints the next commands. Edit the starter to make it your own.

Options are deliberately small:

```sh
npx vjsrouter@latest init .                    # Initialize the current empty directory
npx vjsrouter@latest init my-site --no-install # Write files without installing dependencies
```

The target must be new or empty; an existing `.git` directory is preserved. vjsRouter refuses to overwrite other files. With `--no-install`, run `npm install` in the generated project before using its npm scripts. If installation fails, the generated files are kept so you can retry `npm install` yourself. There is one built-in starter and no template chooser or framework options in the current release.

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
npx vjsrouter dev
```

Remove a variable from the current PowerShell session with `Remove-Item Env:PORT` or `Remove-Item Env:VJS_HOST`.

## Recover an interrupted build

If a build process is interrupted, the next build may report an existing output lock. First confirm that no vjsRouter build is still running, then inspect the recorded output, staging, and backup paths:

```sh
npx vjsrouter recover
```

The command does not infer whether a lock is stale from its PID. It never deletes staging or backup trees. If the old output was moved aside and the configured output path is missing, explicitly restore the recorded previous output with:

```sh
npx vjsrouter recover --restore-previous --confirm-no-build
```

If the current output exists and you have verified it is the one to keep, archive the stale lock metadata to unblock a later build:

```sh
npx vjsrouter recover --keep-current --confirm-no-build
```

Both actions require the explicit confirmation flag. Recovery archives the lock metadata in a `.vjsrouter-recovered-lock-*` directory and leaves backup and staging trees untouched for inspection. Do not remove those trees until you have verified which output is valid. Malformed or ambiguous recovery metadata is refused; inspect the listed paths and follow the diagnostic rather than guessing.

## Exit behavior

`init`, `check`, `build`, and recovery actions exit with a non-zero status when arguments, target directories, configuration, site inputs, or recovery state are invalid. Human-readable errors go to stderr, while help and successful summaries go to stdout. `init` never overwrites files and keeps generated files if dependency installation fails. The internal diagnostic codes are implementation details, not a supported machine-readable output format.

## See also

- [Getting started](getting-started.md)
- [Project model](project-model.md)
- [Development server behavior](development-server.md)
- [Troubleshooting](troubleshooting.md)
