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

Route discovery, page rendering, asset serving, static building, and dev watching all use the same resolved directory settings. A build stages the generated site, verifies the discovered manifest and consumed input fingerprints, and only then attempts to replace `outputDirectory` (by default, `dist/`). Page, layout, and not-found inputs are fingerprinted with file identity and SHA-256 digests. Public assets are hashed as they are staged: unchanged assets are streamed, while CSS is read when a non-root `basePath` requires URL rewriting. If configuration, routes, assets, or consumed file contents change before promotion, the build aborts without replacing the previous output. This is an optimistic consistency check, not a filesystem-wide atomic snapshot or protection from unrelated writers that change inputs after final verification.

Concurrent vjsRouter builds targeting the same output directory are refused using an exclusive sibling lock directory named `.vjsrouter-build-lock-<output-name>`. Promotion first writes `transaction.json`, then moves an existing output to a backup and renames the staged output into place. These are separate renames, not an atomic directory exchange; the output path may be temporarily absent. A failed promotion attempts to restore the previous output, but an interrupted promotion or later cleanup failure can leave recovery work. If a build lock remains, run `vjsrouter recover` to inspect its recorded paths; it does not infer staleness from PID liveness. After confirming no build is active, `vjsrouter recover --restore-previous --confirm-no-build` restores a recorded backup only when the output path is missing, while `vjsrouter recover --keep-current --confirm-no-build` archives the lock metadata only when the current output exists. Both actions preserve staging trees; keeping the current output also preserves any backup. The archived lock retains its transaction metadata. Missing, malformed, or ambiguous recovery state is refused for manual inspection. A lock without `transaction.json` means the replacement step did not record a recovery plan; the prior output has not yet been moved. This lock coordinates vjsRouter builds only; it does not prevent unrelated tools from changing source or output files.

The dev watcher observes changes to the config and starts watching newly configured source directories after a valid update. A malformed config makes the running dev site unavailable with the existing diagnostic page until the config is corrected.

## Deployment base path

The optional `basePath` setting and its URL rewriting rules are specified separately in the [base-path contract](base-path-contract.md). It defaults to `/`; URL text inside JavaScript and meta-refresh content is not rewritten.

## Acceptance cases

- No config file uses the three documented defaults.
- Partial config overrides only the named directories.
- The same configuration is honored by `check`, `build`, and `dev`, including asset reads and watcher updates.
- A config edit that changes source directories is picked up without restarting the dev server.
- Malformed JSON, unknown settings, absolute paths, parent traversal, overlapping directories, and protected paths fail with a diagnostic naming the config file or setting.
- Failures before promotion leave the previous configured output intact and release the lock; promotion failures attempt rollback and preserve recovery paths if interrupted.
- A build that detects source/config/manifest changes before promotion aborts without replacing the previous output.
- At most one concurrent build for an output path proceeds; others fail closed on the exclusive lock without modifying the current output.
