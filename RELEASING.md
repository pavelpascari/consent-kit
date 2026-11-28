# Releasing

The ten packages under `packages/` are published to npm in the `@consent-kit` scope, from the owner's machine. They are released together at one version: changesets keeps every `@consent-kit/*` package in one fixed group. The examples under `examples/` and the website are private and never published.

Nothing in this repository publishes on its own. No CI job, git hook or lifecycle script runs `pnpm release`; it runs only when you type it.

## Prerequisites

- Node.js 22.6 or newer, pnpm 10 (the version in `packageManager`), npm 10.9 or newer. `pnpm publish` hands each tarball to `npm publish`.
- An npm account that is a member of the `@consent-kit` organization with publish rights, with two-factor authentication on.
- Logged in on this machine: `npm login`, then `npm whoami` prints your user name.
- A clean checkout of `main` that matches `origin/main`. `pnpm publish` checks this and stops (or asks) when the tree is dirty, the branch is not `main`, or the branch is behind its remote.

Packages published from a laptop carry no provenance statement; npm generates one only for a publish from a supported CI provider, and only for a public repository.

## Every release

### 1. Record what changed

Each pull request that changes a published package adds a changeset:

```sh
pnpm changeset
```

Pick the packages and the bump (`patch`, `minor` or `major`) and describe the change for users. Because the group is fixed, every package is released at the new version, whichever ones the changesets name.

### 2. Version

On an up-to-date `main`:

```sh
pnpm changeset version
pnpm install
```

This consumes the changesets, sets the new version in every package's `package.json`, and writes each package's `CHANGELOG.md`. `pnpm install` refreshes the lockfile. Review the diff, commit it as `chore(release): version <version>` and push it to `main` (directly or through a pull request, as usual).

The CLI's optional peer dependency on `@consent-kit/audit` is the open range `>=0.1.0`, so a release does not escalate the CLI's bump to a major one.

### 3. Check

```sh
pnpm check
```

It must exit 0: typecheck, unit tests, browser tests, build.

### 4. Dry run

```sh
pnpm release:dry
```

It builds every package and runs `pnpm -r --filter './packages/*' publish --dry-run`. Nothing is uploaded and no login is needed. Read the summary: ten packages at the new version, in dependency order (`@consent-kit/schema` before the packages that depend on it, `@consent-kit/cli` last), each with only `dist/`, `README.md`, `LICENSE`, `package.json` and, for schema and server, `registry.schema.json` and `migrations/`. `workspace:*` dependencies appear as the exact new version.

### 5. Publish

```sh
pnpm release
```

It builds every package, then runs `pnpm -r --filter './packages/*' publish --access public`. pnpm publishes in dependency order and skips any package whose version is already on npm.

npm asks for two-factor authentication: either it prints a URL to approve the publish in the browser, or it prompts for a one-time password. To pass a code from an authenticator app up front:

```sh
pnpm release --otp=123456
```

A code expires after about 30 seconds and may not last through all ten packages. `pnpm release` builds first, which can use up the code before the first upload; when the packages are already built, publish directly so the code goes further:

```sh
pnpm -r --filter './packages/*' publish --access public --otp=123456
```

A shell that cannot prompt (a script, CI, or a command run through an assistant's `!` prefix) gets no prompt at all and fails with `EOTP`: pass `--otp` there. If a publish fails with `EOTP`, run `pnpm release` again with a fresh code: the packages already published are skipped.

### 6. Tag

Tag the commit you published, with the version shared by every package, and push the tag:

```sh
git tag -a v<version> -m "v<version>"
git push origin v<version>
```

Check the result on npm: `npm view @consent-kit/cli version` prints the new version.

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
