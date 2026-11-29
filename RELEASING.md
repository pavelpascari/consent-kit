# Releasing

The ten packages under `packages/` are published to npm in the `@consent-kit` scope. They are released together at one version: changesets keeps every `@consent-kit/*` package in one fixed group. The examples under `examples/` and the website are private and never published.

Releases go through GitHub Actions: a release pull request, and a publish that waits for the maintainer's approval. Nothing reaches npm without that approval. Publishing from the owner's machine still works, as a fallback (below).

## Every release

### 1. Record what changed

Each pull request that changes a published package adds a changeset:

```sh
pnpm changeset
```

Pick the packages and the bump (`patch`, `minor` or `major`) and describe the change for users. Because the group is fixed, every package is released at the new version, whichever ones the changesets name.

### 2. Prepare

Run the [Prepare release](.github/workflows/release-prepare.yml) workflow on `main` (Actions → Prepare release → Run workflow). It runs `pnpm changeset version`, which consumes the changesets, sets the new version in every package and writes each package's `CHANGELOG.md`. It commits that to `release/v<version>` (signed by GitHub) and opens the pull request "chore(release): version <version>", with the release notes in its description. It refuses to run when `.changeset/` has no changeset, the version is tagged already, or its release branch exists.

The CLI's optional peer dependency on `@consent-kit/audit` is the open range `>=0.1.0`, so a release does not escalate the CLI's bump to a major one.

### 3. Review and merge

GitHub holds the CI run of a pull request a bot opened: press "Approve and run" on the pull request, and let `check` (`pnpm check`: typecheck, unit tests, browser tests, build) pass. The diff is the versions, the CHANGELOGs and the deleted changesets. Merge it.

### 4. Approve the publish

The merge runs [`release.yml`](.github/workflows/release.yml). Its `build` job runs `pnpm check` again on the merged commit, packs every package with `pnpm pack` (`workspace:*` becomes the exact version) and writes their SHA-256 sums and the release notes. The `publish` job then waits in the `release` environment: approve it from the run's page (Review deployments). Only then does it

- publish the ten tarballs to npm, dependencies first, with [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC: no stored token) and provenance, `latest` for a release and `beta` for a pre-release (a version with a `-`);
- tag the merged commit `v<version>`;
- create the GitHub release with the tarballs, `SHA256SUMS` and the notes ([`scripts/release-notes.mjs`](scripts/release-notes.mjs): each change once, under its bump, with the packages it names).

Check the result: `npm view @consent-kit/cli version` prints the new version.

To retry a release that failed after the merge (a flaky browser test, a publish that stopped halfway), run the Release workflow on `main` by hand. It releases the version that is not tagged yet, from the commit that set it, and skips what is already done: packages already on npm, the tag, the GitHub release.

### One-time setup

- **GitHub, Actions:** Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests", for the prepare workflow.
- **GitHub, environment:** a `release` environment with the maintainer as required reviewer and deployments limited to `main` (Settings → Environments). The release workflow refuses to publish when it is missing or has no required reviewer.
- **npm, trusted publishers:** on each of the ten packages, Settings → Trusted publishing → GitHub Actions: user `pavelpascari`, repository `consent-kit`, workflow `release.yml`, environment `release`. Or from a terminal, with npm 11.10 or newer (`npx npm@11`), once per package:

  ```sh
  npm trust github @consent-kit/<name> --repo pavelpascari/consent-kit --file release.yml --env release --allow-publish --yes
  ```

  Once all ten have one, npm can refuse every other way of publishing them: each package's Settings → Publishing access → "Require two-factor authentication and disallow tokens".

## Publishing from your machine (fallback)

Only if the workflow cannot be used. Packages published from a laptop carry no provenance statement.

Prerequisites: Node.js 22.6 or newer, pnpm 10 (the version in `packageManager`), npm 10.9 or newer; an npm account in the `@consent-kit` organization with publish rights and two-factor authentication (`npm login`, then `npm whoami`); a clean checkout of `main` that matches `origin/main`.

```sh
pnpm changeset version && pnpm install   # commit as chore(release): version <version>, merge to main
pnpm check
pnpm release:dry                         # ten packages at the new version, in dependency order
pnpm release                             # or: pnpm -r --filter './packages/*' publish --access public --otp=123456
git tag -a v<version> -m "v<version>" && git push origin v<version>
```

`pnpm release` builds every package, then runs `pnpm -r --filter './packages/*' publish --access public`; it publishes in dependency order and skips any package whose version is already on npm. npm asks for two-factor authentication. A shell that cannot prompt (a script, or a command run through an assistant's `!` prefix) fails with `EOTP`: pass `--otp`. A code lasts about 30 seconds and may not last through all ten packages; run it again with a fresh code, and the packages already published are skipped. Merging the version commit to `main` also starts the Release workflow: cancel it, or leave its publish unapproved, before publishing by hand.

## The first release, 0.1.0

The versions are already set to 0.1.0 in every `package.json`; there is no changeset for it, and the first `CHANGELOG.md` entries appear with the next release. So the first release skipped steps 1 and 2. It was published on 28 November 2026 and tagged `v0.1.0`; the commands, for reference:

```sh
npm login
npm whoami
git switch main && git pull --ff-only
pnpm install --frozen-lockfile
pnpm check
pnpm release:dry
pnpm release
git tag -a v0.1.0 -m "v0.1.0"
git push origin v0.1.0
```

Before running `pnpm release` for the first time, create the `@consent-kit` organization on npm (if it does not exist yet) with your account as an owner. A scoped package is private by default; `--access public` and `publishConfig.access` in each package publish it as public, which is free for an organization.

## Unpublishing

npm allows `npm unpublish <package>@<version>` within 72 hours of the publish only if no other public package depends on it, and a version number can never be reused. Prefer `npm deprecate @consent-kit/<name>@<version> "<reason>"` and a new patch release.
