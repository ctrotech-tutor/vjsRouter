# npm release runbook (internal)

`vjsrouter@0.1.0` and `vjsrouter@0.2.0` are published. The npm registry reports `0.2.0` as latest, and a clean registry consumer installed it, scaffolded a site, and passed `check` and `build`. A GitHub Release `v0.2.0` and matching release-workflow run were not found during verification, so do not claim that the automated workflow published `0.2.0`. Do not create a GitHub Release for `v0.2.0` after the fact; the release workflow would attempt to publish the already-existing version.

The owner has requested that the GitHub Release workflow handle future npm releases. The workflow is `.github/workflows/release.yml`. At the last setup check, no `npm-publish` GitHub Environment existed, and npm Trusted Publisher configuration could not be verified from this workspace. Configure and verify both before publishing a future version. No npm token is stored or requested here.

## Workflow behavior

The workflow runs only when a GitHub Release is published. It reruns the Ubuntu/macOS/Windows × Node 22.18/24 matrix, documentation verification, package dry run, packed-consumer install, and dependency audits before publishing. The publish job checks that the tag matches `v${package.json.version}`, the tagged commit is on `main`, and package/license metadata remains valid. It uses npm Trusted Publishing (OIDC) with provenance, not an `NPM_TOKEN`.

## Required one-time setup for the next release

1. In GitHub repository **Settings → Environments**, create the exact environment `npm-publish`. Configure release approval and branch/tag protections appropriate for the project. The workflow references this environment, but it was absent at the last check; the current workspace could not create it because GitHub returned HTTP 403 for environment administration.
2. In the `vjsrouter` package settings on npmjs.com, add a **GitHub Actions Trusted Publisher** with these exact values:
   - owner: `ctrotech-tutor`
   - repository: `vjsRouter`
   - workflow filename: `release.yml` (basename only)
   - environment: `npm-publish`

   The npm account settings are not accessible from this workspace, so this configuration remains unverified. Do not share passwords, tokens, or 2FA codes in chat.
3. Ensure the release workflow is enabled and its OIDC/trusted-publisher settings match. Do not fall back to a stored npm token.

## Future release procedure

1. Merge and verify the release changes on `main`; update `package.json` and `package-lock.json` to the new, unpublished version and finalize `CHANGELOG.md`.
2. Confirm the package dry run contains the CLI, guides, and starter template, and verify the full CI/security matrix.
3. Create a GitHub Release from the merged `main` commit with the exact matching `vX.Y.Z` tag. Publishing that GitHub Release triggers the release workflow, which runs its checks and publishes to npm via OIDC.
4. After the workflow succeeds, verify the npm version, tarball contents, provenance, and a clean consumer install/build. Never separately run `npm publish` for the same version.

The workflow YAML cannot prove repository environment protections or npm Trusted Publisher account settings. A maintainer must verify those settings in their respective interfaces before the next release.
