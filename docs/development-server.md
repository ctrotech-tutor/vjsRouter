# Local development server

Run `vjsrouter dev` from your site directory to serve the pages while you work. It uses the same route discovery and document validation as `check` and `build`.

```sh
npx vjsrouter dev
```

By default the server binds to `127.0.0.1:3000`. The command prints the local URL and the page/public directories it watches. Press Ctrl+C to stop it.

## Live updates and invalid edits

The development server watches the configured pages and public directories. When a valid change is detected, it refreshes the project state and sends a browser update; open pages reload so you see the latest content. Filesystem notifications vary by operating system and filesystem, so a change may take a moment to appear.

If a change makes the project invalid, the server reports the issue in its terminal and temporarily responds with an unavailable page. Fix the reported problem and the page recovers when the project becomes valid again. The server does not replace your source files.

Pages and public assets must be regular files inside their configured directories; symbolic links are not supported. Before serving a discovered page or asset, the server rechecks its path and opened file. If a file or nested directory is replaced with a symlink after startup, the server refuses that request instead of following the link outside the project. Restore a regular file/directory and check the project again. These checks are defense in depth, not an atomic filesystem lock against another process racing path changes.

The reload client uses same-origin JavaScript and an EventSource connection. If your page sets a Content Security Policy, its `script-src` and `connect-src` policies must permit those same-origin development resources. Production builds do not include the development reload client.

## Choose another port or bind address

Set `PORT` to a valid integer from `0` through `65535`. Port `0` asks the operating system to choose an available port; the selected port appears in the startup message.

The default host is loopback, so other devices cannot connect. To intentionally make the server reachable from a container, preview proxy, or trusted local network, set `VJS_HOST` to `0.0.0.0`:

```sh
PORT=4173 VJS_HOST=0.0.0.0 npx vjsrouter dev
```

PowerShell:

```powershell
$env:PORT = '4173'
$env:VJS_HOST = '0.0.0.0'
npx vjsrouter dev
```

Binding to all interfaces exposes the development server to reachable networks. Use it only when needed, and do not treat the development server as a production server.

## Troubleshooting watcher behavior

- Confirm the terminal still shows the server running and that the browser is using the printed host and port.
- Check the terminal for a validation error after the last edit.
- If changes are on a network-mounted or synchronized directory, filesystem notifications may be delayed or incomplete. Try a local disk checkout and restart the server.
- If the server cannot bind, choose another `PORT` and check whether a local firewall or another process is using the address.
- If a page's strict CSP blocks reloads, allow the same-origin development script and EventSource connection, or temporarily relax the policy only in local development.

The watcher is a development convenience. Always run `npx vjsrouter check` and `npx vjsrouter build` before deploying.

## See also

- [CLI reference](cli-reference.md)
- [Configuration reference](design/configuration-contract.md)
- [Troubleshooting](troubleshooting.md)
