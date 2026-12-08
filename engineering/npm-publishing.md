# npm release setup (internal runbook)

This repository is not authorized for publication yet. `package.json` intentionally remains `private: true`; the workflow rejects a release while that guard is set. Do not publish, create a release, disable the guard, configure npm trust, or add credentials until the project owner has confirmed the decisions below.

## Workflow design

`.github/workflows/release.yml` is triggered only when a GitHub Release is published. It reruns the full Ubuntu/macOS/Windows × Node 22.18/24 matrix, production audit, package dry run, and packed-install test before the publish job can start. The publish job additionally verifies that:

- the release tag exactly equals `v${package.json.version}`;
- the tagged commit is an ancestor of `main`;
- the package is no longer private and has an SPDX license;
- the canonical repository URL and public/provenance publish settings are present.

The publish job uses a GitHub-hosted Node 24 runner and npm trusted publishing (OIDC), not an `NPM_TOKEN` secret. It uses the protected GitHub environment `npm-publish`. Pinning GitHub Actions to full commit SHAs reduces mutable-tag risk; Dependabot is configured to propose updates. npm's trusted-publishing requirements currently specify npm CLI 11.5.1+ and Node 22.14.0+, and the workflow explicitly installs npm 12.2.3 on Node 24. Trusted publishing for npm also provides provenance automatically when the repository and package are public. The workflow passes `--provenance` explicitly as a fail-closed release expectation.

## Maintainer setup after release decisions

1. Confirm package identity/name, public/unscoped-vs-scoped distribution, support contact, versioning, and maintainers with publish authority. The owner approved MIT and the copyright line `Copyright © 2026 Odejobi Abiola Samuel`; the owner supplied `ctrotech` and `ctrotech tutor insights` as associated identities. Review the staged tarball before making `private` false.
2. Review `package.json` metadata (`description`, owner-supplied `author`, `repository`, `bugs`, and `keywords`); the approved `MIT` SPDX field and `LICENSE` notice are now staged. Add any approved `homepage` only after the final support/deployment decision. Keep `repository.url` exactly `https://github.com/ctrotech-tutor/vjsRouter.git` for npm provenance.
3. Configure the GitHub `npm-publish` environment with required reviewers (preferably at least one person other than the release initiator where team size permits), allowed deployment branches/tags restricted to release tags, and no unnecessary secrets. Do not add an npm write token; the workflow is designed for OIDC.
4. Publish the first package version through the maintainer's npm account with 2FA after all local/CI gates and the legal/package review pass. npm's trusted-publisher configuration is attached to an existing package; this one-time bootstrap is the only manual publish. Do not automate a token-based bootstrap.
5. On npmjs.com, configure the package's Trusted Publisher as GitHub Actions with organization/user `ctrotech-tutor`, repository `vjsRouter`, workflow filename `release.yml`, and environment name `npm-publish`. Allow direct `npm publish` only if that is the chosen workflow. npm's trusted publisher fields are case-sensitive; the filename is only the basename, not `.github/workflows/release.yml`.
6. Verify the trust configuration with a non-production rehearsal if npm offers a suitable staging path; otherwise use a planned patch release only after a maintainer approves. Check the GitHub environment protection, tag/version gate, and OIDC configuration before publishing a stable release.
7. For each later release: merge verified changes to `main`, update `version` and `CHANGELOG.md`, run all checks, create an annotated `vX.Y.Z` tag and GitHub Release from that main commit, review release notes/tarball contents, then publish the GitHub Release to permit the protected job to proceed. Verify npm dist-tag, package contents, provenance/audit signatures, install/test against the published version, and GitHub release attachment.

## GitHub repository controls to enable manually

- Require PRs and all six `Tests · <OS> · Node <version>` matrix jobs for changes to `main`; require CodeQL where available. Require at least one approving review, dismiss stale approvals, and require conversation resolution. Choose whether administrators can bypass only for emergency recovery.
- Enable Dependabot security updates and GitHub secret scanning/push protection if available for this public repository. CodeQL and dependency review are not substitutes for secret scanning or review.
- Protect release tags `v*` with a ruleset if the repository's plan supports it. Restrict who may create releases and approve the `npm-publish` environment.
- Enable private vulnerability reporting or security advisories so `SECURITY.md` has a genuinely private reporting channel.

These repository settings cannot be safely expressed or fully verified by workflow files alone. They require a maintainer with repository administration rights and review of the resulting settings page.

## Decisions still required

The owner-approved MIT license and personal copyright notice are staged; the package remains `private: true`. Package scope, support contact, versioning policy, and publish authority are still unconfirmed. Keep the private guard until the owner separately authorizes a release and required registry/repository setup is complete. The code does not request or store npm credentials, and no npm publication or trust relationship has been performed by this work.
