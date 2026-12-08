# Project configuration contract

**Status:** Initial JSON contract implemented, including a documented base-path option  
**Date:** 2026-12-06

## Why keep configuration small

Most projects should work with the defaults and no configuration. A project that already has a preferred source layout or deploy directory should be able to point to it without moving files or adding a JavaScript config runtime. This first contract configures directories only; it does not add aliases, routing rules, or a plugin surface.

## File and defaults

An optional `vjsrouter.config.json` lives in the project root. If the file is absent, these defaults apply:

| Setting | Default | Purpose |
| --- | --- | --- |
| `pagesDirectory` | `src/pages` | HTML pages, layout, and custom not-found page |
| `publicDirectory` | `public` | Static files copied and served as assets; the directory may be absent |
| `outputDirectory` | `dist` | Complete static build output |
| `basePath` | `/` | URL prefix where the site is mounted |

A project can override only the directories it needs:

```json
{
  "pagesDirectory": "website/pages",
  "publicDirectory": "website/assets",
  "outputDirectory": "release/site",
  "basePath": "/docs/"
}
```

The three directory settings are relative to the project root. `/` and `\\` separators are accepted and normalized for the current platform. Absolute paths, `..` segments, empty paths, and a path resolving to the project root are rejected. Directory settings must be disjoint; output may not overlap either source directory. Paths may not overlap the config file, `.git`, or `node_modules`, and existing symlink components are refused to avoid writes or reads escaping the project unexpectedly. `basePath` is a URL path rather than a filesystem path and follows the separate [base-path rules](base-path-contract.md).

The JSON object is strict: unknown setting names and invalid values are errors, not ignored fields. Missing properties keep their defaults. There are no command-line or environment overrides in this first version; one project file is the source of truth for `check`, `build`, and `dev`.

## Shared behavior

Route discovery, page rendering, asset serving, static building, and dev watching all use the same resolved directory settings. `outputDirectory` is replaced only after a successful build, as with the default `dist/` output. A build records the identity and SHA-256 digest of each page/layout/not-found input it consumes, hashes streamed public assets as they are staged, and verifies both the discovered manifest and consumed file fingerprints again before replacing the output. If configuration, routes, assets, or file contents change while the build runs, it aborts and preserves the prior output; rerun after edits stop. This is an optimistic consistency check, not a filesystem-wide atomic snapshot or protection from unrelated writers that change inputs after final verification. Concurrent vjsRouter builds targeting the same output directory are refused using an exclusive sibling lock directory named `.vjsrouter-build-lock-<output-name>`. Promotion uses a backup rename followed by a staging rename, so the output path is not an atomic directory exchange and may be temporarily absent between those operations. If a process is interrupted and leaves that lock behind, the next build fails safely. After confirming no build is still running, inspect `transaction.json`: once promotion begins it records the output, staging, backup, and whether a previous output existed. If the output is missing and the recorded previous-output backup exists, restore it before removing the lock; inspect any surviving staging tree before cleanup. Before promotion, no transaction plan is recorded and the old output has not been moved. This lock coordinates vjsRouter builds only; it does not prevent unrelated tools from changing source or output files. The dev watcher observes changes to the config and starts watching newly configured source directories after a valid update. A malformed config makes the running dev site unavailable with the existing diagnostic page until the config is corrected.

## Deployment base path

The optional `basePath` setting and its URL rewriting rules are specified separately in the [base-path contract](base-path-contract.md). It defaults to `/`; URL text inside JavaScript and meta-refresh content is not rewritten.

## Acceptance cases

- No config file uses the three documented defaults.
- Partial config overrides only the named directories.
- The same configuration is honored by `check`, `build`, and `dev`, including asset reads and watcher updates.
- A config edit that changes source directories is picked up without restarting the dev server.
- Malformed JSON, unknown settings, absolute paths, parent traversal, overlapping directories, and protected paths fail with a diagnostic naming the config file or setting.
- A failed build leaves the previous configured output intact and releases its output lock.
- A build that detects source/config/manifest changes before promotion aborts without replacing the previous output.
- Concurrent builds for one output path have one deterministic winner; an existing/interrupted lock fails closed without modifying current output and explains safe manual recovery.
