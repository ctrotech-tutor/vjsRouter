# Contributing

Thanks for helping improve vjsRouter. The project is an experimental static-first HTML tool; please open an issue before a substantial feature so the scope and compatibility contract can be discussed.

## Development setup

- Use Node.js 22.18 or newer and npm.
- Install package dependencies with `npm ci`.
- Run `npm test`, `npm run check:types`, `npm run check`, and `npm run build` before submitting.
- For documentation changes, run `npm ci` and `npm run check` from `website/`, then `npm run verify:base -- --base=/` and `npm run verify:base -- --base=/vjsRouter` there.
- For lifecycle changes, also run `npm run stress`; `npm run soak -- 10` is a diagnostic soak, not a CI threshold.
- Run `npm audit --omit=dev` and `git diff --check` before proposing a release-related change.

## Changes

- Keep implementation modules internal; do not add public exports or promise stable programmatic APIs without an explicit design decision.
- Add regression tests for behavior changes, including failure and cleanup paths.
- Preserve deterministic builds and user data on failures. Do not add arbitrary input limits or performance complexity without a documented workload and before/after evidence.
- Keep package output restricted to the compiled CLI, required README/license files, and selected user-facing docs. Do not include local state, credentials, private project data, or internal status reports.
- Update user-facing docs and engineering contracts when behavior or limitations change.
- Do not publish packages or create public releases from a development PR.

Pull requests should explain the behavior change, why it is needed, tests run, compatibility effects, and any remaining limitations. Cross-platform filesystem or watcher changes require the Ubuntu/macOS/Windows × supported Node matrix; local Linux results alone are not cross-platform evidence.
