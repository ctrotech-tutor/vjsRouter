# Changelog

All notable changes to vjsRouter are documented here. Keep entries user-focused; add a release date only when it has been verified.

## 0.4.0

- Added `vjsrouter recover` to inspect interrupted build transactions, restore a recorded previous output when the configured output is missing, or archive stale lock metadata while keeping the current output.
- Recovery mutations require explicit confirmation that no build is active; malformed or unsafe transaction paths are refused, and staging/backup trees are preserved for inspection.

## 0.3.2

- Hardened development-server page and asset reads against symlinked paths introduced after project discovery; unsafe requests are rejected rather than served from outside the discovered source tree.
- No CLI command, route, build-output, or browser-runtime behavior changed.

## 0.3.1

- Corrected stale published-version information in the getting-started, CLI, and troubleshooting guides; starter examples now use the latest published CLI.
- No CLI or runtime behavior changed.

## 0.3.0

- Added an experimental, opt-in browser runtime for composing complete HTML pages into a same-origin shared layout without the CLI or a build step.
- Kept browser mode separate from the CLI workflow; it does not add client-side navigation, project validation, base-path rewriting, or executable layout scripts.
- Added Chromium, Firefox, and WebKit browser checks, package-entry verification, and release gating before npm publication.

## 0.2.0

- Added `vjsrouter init [directory]` with a generic, branded HTML starter, `--no-install`, safe empty-directory checks, optional dependency installation, and ready-to-run npm scripts.
- Included the starter templates in the npm package and expanded isolated packed-consumer coverage to scaffold, check, and build a generated project.
- Updated the CLI reference, getting-started guide, README, and troubleshooting guide for the initializer and current release boundary.

## 0.1.0

- Published the initial pre-1.0 release with the `vjsrouter` CLI for checking, developing, and building static-first HTML sites.
- Added configurable project directories and base-path support, local development watching/live reload, and cross-platform CI.
- Added structured diagnostics, staged build recovery, conservative HTML/CSS URL rewriting, and route/build/development-server regression coverage.
