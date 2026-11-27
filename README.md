# consent-kit

consent-kit is a toolkit for keeping a website's cookie banner, privacy policy data and actual browser behaviour in agreement. You describe every cookie, storage key, third-party script, iframe and endpoint your site uses in one file, `privacy.registry.yaml`, together with its purpose and consent category. The registry is validated, diffed against the last released version, and compiled into the files the site needs: a [vanilla-cookieconsent](https://github.com/orestbida/cookieconsent) configuration, a policy snapshot, a guard manifest, a Content-Security-Policy and a typed storage module.

The generated files are then enforced in three places. An ESLint rule keeps application code from using raw browser storage APIs instead of the generated storage facade. A small inline script, the guard, checks cookie, storage, script and iframe writes in the browser against the registry and the visitor's current consent. The Content-Security-Policy limits which scripts and frames can load at all. `consent-kit build --check` fails in CI when the generated files no longer match the registry.

consent-kit is tooling, not legal advice. It does not make a site compliant with GDPR, the ePrivacy Directive or any other law, and it cannot tell you whether your registry is complete or your purposes are lawful. Have your setup reviewed by someone qualified to do that.

## Packages

| Package | Directory | What it provides |
| --- | --- | --- |
| `@consent-kit/schema` | `packages/schema` | Registry types and JSON Schema, `parseRegistry` / `validateRegistry`, and the semantic diff between two registry versions. |
| `@consent-kit/compiler` | `packages/compiler` | `compile` and its parts: policy snapshot, CookieConsent config, guard manifest, Content-Security-Policy, registry module, and the consent-gated script tags (`consentScriptTag`) and iframe placeholders (`consentEmbed`). |
| `@consent-kit/presets` | `packages/presets` | Provider presets: versioned, sourced declarations of third-party tools that a registry adopts with a `presets` entry instead of declaring the processor and artefacts by hand. See its README and CONTRIBUTING guide. |
| `@consent-kit/guard` | `packages/guard` | The browser runtime guard: `installGuard` for bundled code and `renderInlineGuard` for the inline `<head>` script. |
| `@consent-kit/storage` | `packages/storage` | `createStorage`, a typed, consent-aware facade over cookies and web storage with `clearUnconsented()` for cleanup after a withdrawal; `syncEmbeds`, which activates embed placeholders; and the generator for a project's storage module. |
| `eslint-plugin-consent-kit` | `packages/eslint-plugin` | The `consent-kit/no-raw-storage` rule and a `recommended` flat config. |
| `consent-kit` | `packages/cli` | The `consent-kit` command: `check`, `diff`, `build`, `docs`, `release`, `script-tag` and `audit`. Also re-exports the helpers a site's build script needs (`parseRegistry`, `consentScriptTag`, `consentEmbed`, `guardManifest`, `contentSecurityPolicy`, `renderInlineGuard`). |
| `@consent-kit/documents` | `packages/documents` | Generates the privacy policy, cookie table, record of processing (Art. 30), processor list, field notices and changelog entry in English and German from a phrase library. Every phrase is an unreviewed draft until a lawyer's review is recorded; documents say so visibly. Run it as `consent-kit docs`. |
| `@consent-kit/presets` | `packages/presets` | Provider presets: versioned declarations of one third-party tool that a registry adopts in a few lines. Ships a draft Plausible preset and a synthetic one for the example site. |
| `@consent-kit/audit` | `packages/audit` | The browser audit: drives a running site with Playwright and checks what it really does against the registry. Run it as `consent-kit audit <url>` or `consent-kit-audit`. An optional peer of `consent-kit`, installed separately because it brings Playwright. |

## Development

Requires Node.js 22.6 or newer and pnpm 10. Published packages run on Node.js 20 or newer.

```sh
pnpm install
pnpm test        # vitest, all packages
pnpm typecheck   # tsc --noEmit in every package (generates the example's consent files first)
pnpm build       # compile every package to dist/ (ESM and .d.ts)
pnpm check       # typecheck, test and build
```

Inside the repository, packages resolve to each other's TypeScript source, so nothing needs building to run the tests or the CLI:

```sh
node --experimental-strip-types packages/cli/src/bin.ts check --registry packages/schema/fixtures/vacation-planner.registry.yaml
```

The published entry points (`dist/`) are set through `publishConfig` in each `package.json` and apply when a package is packed or published with pnpm. After `pnpm build`, the compiled CLI runs with plain `node`:

```sh
node packages/cli/dist/bin.js --help
```

`examples/static-site` imports files that `consent-kit build` generates (`src/consent.gen/`, git-ignored). `pnpm typecheck` generates them first, so it works on a fresh clone; `pnpm --filter @consent-kit/example-static-site build` builds the whole example site.

### The inline guard

`packages/guard/src/runtime.gen.ts` is generated from `packages/guard/src/runtime.ts` and checked in. It holds the minified text of the inline guard, whose SHA-256 hash goes into the generated Content-Security-Policy, so it must not depend on how the package was loaded. After changing `runtime.ts`, regenerate it:

```sh
pnpm generate
```

A test fails while the generated file is out of date.

The inline guard has to be inlined byte-for-byte as generated (`guard.inline.js`, including its trailing newline): the Content-Security-Policy allows it by hash, and the browser silently refuses a script whose text differs. `consent-kit audit` fails its "runtime guard installed" check when a page ships the guard but it did not run.

### Releases

Versioning uses [changesets](https://github.com/changesets/changesets). Add one with `pnpm changeset`.

## License

MIT
