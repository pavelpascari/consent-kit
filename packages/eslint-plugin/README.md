# @consent-kit/eslint-plugin

One ESLint rule, `@consent-kit/no-raw-storage`, which reports raw browser storage and beacon APIs (`localStorage`, `document.cookie`, `navigator.sendBeacon` and others) in first-party code and points at the storage facade that `consent-kit build` generates.

```sh
npm install --save-dev @consent-kit/eslint-plugin
```

```js
// eslint.config.js
import consentKit from '@consent-kit/eslint-plugin';

export default [consentKit.configs.recommended];
```

The `recommended` config registers the plugin under the `@consent-kit` namespace and sets `@consent-kit/no-raw-storage` to `error`. Needs ESLint 9 or later, flat config.

- [ESLint plugin reference](https://consent-kit.com/docs/manual/reference/eslint-plugin/)
- [Migrate raw storage calls to the facade](https://consent-kit.com/docs/manual/guides/migrate-to-the-storage-facade/)

MIT licensed.
