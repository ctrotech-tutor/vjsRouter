# CLI reference

The `vjsrouter` executable runs from the current working directory. Run it at the root of the site—the directory containing `vjsrouter.config.json`, if present. Without a config file, vjsRouter uses the default `src/pages`, `public`, and `dist` directories.

## Commands

| Command | What it does | Writes production output? |
| --- | --- | --- |
| `vjsrouter check` | Discovers routes and assets, validates configuration, and checks page/layout documents. | No |
| `vjsrouter dev` | Checks the project, starts the local development server, and watches page and public files. | No |
| `vjsrouter build` | Validates and writes the static site to the configured output directory. | Yes |
| `vjsrouter help` | Prints command usage. | No |
| `vjsrouter --version` | Prints the installed package version. `-v` and `version` are also accepted. | No |

There are no command-specific flags in v0.1. Use `vjsrouter --help` for the installed CLI's usage text.

## Typical project scripts

Add scripts to your site's `package.json` so the workflow is easy to remember:

```json
{
  "scripts": {
    "check": "vjsrouter check",
    "dev": "vjsrouter dev",
    "build": "vjsrouter build"
  }
}
```

Then run:

```sh
npm run check
npm run dev
npm run build
```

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

`check` and `build` exit with a non-zero status when configuration or site inputs are invalid. Human-readable errors go to stderr, while successful summaries go to stdout. The internal diagnostic codes are implementation details, not a supported machine-readable output format.

## See also

- [Getting started](getting-started.md)
- [Development server behavior](development-server.md)
- [Troubleshooting](troubleshooting.md)
