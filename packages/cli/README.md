# @consent-kit/cli

The `consent-kit` command. It validates `privacy.registry.yaml`, classifies its changes since the last release, and writes the files a site needs: the CookieConsent configuration, the policy snapshot, the guard, the Content-Security-Policy, the typed storage module and the privacy documents.

```sh
npm install --save-dev @consent-kit/cli
npx consent-kit check
npx consent-kit build
npx consent-kit docs
```

Commands: `check`, `diff`, `build`, `docs`, `release`, `script-tag` and `audit`. Run `npx consent-kit --help` for the flags.

`consent-kit audit <url>` checks a running site in a real browser. It needs the optional package [`@consent-kit/audit`](https://www.npmjs.com/package/@consent-kit/audit), installed next to this one, and Playwright's Chromium:

```sh
npm install --save-dev @consent-kit/audit
npx playwright install chromium
```

The package also exports what a site's build script needs, so a build script has one dependency: `run`, `parseRegistry`, `consentScriptTag`, `consentEmbed`, `guardManifest`, `contentSecurityPolicy`, `describeCspDeviations`, `renderInlineGuard` and `buildOutputs`.

```js
import { consentScriptTag, parseRegistry } from '@consent-kit/cli';
```

consent-kit is tooling, not legal advice. Generated documents are unreviewed drafts and say so.

- [Getting started](https://consent-kit.com/docs/manual/getting-started/)
- [CLI reference](https://consent-kit.com/docs/manual/reference/cli/)
- [Build-script helpers](https://consent-kit.com/docs/manual/reference/runtime-api/#build-script-helpers)

Requires Node.js 22 or newer. MIT licensed.
