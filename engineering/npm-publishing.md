# npm release runbook (internal)

## Current release status

- `vjsrouter@0.3.2` is the npm `latest` release, published from merged `main` commit `824502f69e79e3ef02ec7ea8a1c3c5c084b064f6`.
- GitHub Release `v0.3.2` is published. Release workflow run `49113556855` completed successfully, including the cross-platform product checks, documentation checks, Chromium/Firefox/WebKit browser tests, and npm Trusted Publishing with provenance.
- The workflow uses the GitHub Environment `npm-publish`. The environment exists; its current GitHub API record has no protection rules, so approval or branch protections should not be assumed.
- Trusted Publishing is proven by the successful workflow and the npm registry's trusted-publisher/provenance metadata for `0.3.2`. Do not create or use a long-lived npm token for this workflow.

## Workflow behavior

`.github/workflows/release.yml` runs when a GitHub Release is published, or on an authorized manual retry with a release tag. The release-verification matrix runs on Ubuntu, macOS, and Windows with Node.js 22.18.0 and 24.x. It runs product tests, type checking, example check/build, package dry-run, and production-dependency audit. A separate Node 24 job checks the documentation site, verifies root and `/vjsRouter` base-path builds, and audits website dependencies. Browser E2E runs separately on Chromium, Firefox, and WebKit.

Only after all verification jobs pass does the publish job use OIDC to run `npm publish --access public --provenance`. It verifies the release tag matches `v${package.json.version}`, the release/tag source is on `main`, and package, license, repository, and publish metadata match the workflow's release gate.

## Future release procedure

1. Prepare a focused, user-meaningful change. Update `package.json`, `package-lock.json`, `CHANGELOG.md`, and version-sensitive documentation together. Never reuse an already-published version.
2. Run the local product gates and documentation checks with supported Node versions; review the package dry run and ensure user materials are not included.
3. Open a PR from the active branch. Wait for the full required CI/security checks, review the final diff, and merge it to `main`.
4. Create a non-draft GitHub Release from the merged `main` commit with the exact matching `vX.Y.Z` tag. Publishing the GitHub Release triggers the release workflow.
5. Wait for the release workflow to finish successfully. Then verify the npm `latest` dist-tag, exact version record, provenance, tarball contents, and a clean consumer install/build. Do not claim public availability before registry verification.
6. If the website changed, deploy it separately according to `website/README.md` and verify the production alias and rendered pages. A package release does not itself deploy the documentation site.

Never run `npm publish` separately for a version handled by the release workflow. If the workflow fails, inspect the failed job first; only retry through the workflow after confirming the GitHub Release and `main` source still meet its gate.
