# @consent-kit/compiler

Compiles a consent-kit registry into the files a site needs: the policy snapshot, the [vanilla-cookieconsent](https://github.com/orestbida/cookieconsent) configuration, the guard manifest, the strict Content-Security-Policy, the registry module, consent-gated `<script>` tags and iframe placeholders.

Most projects use it through [`@consent-kit/cli`](https://www.npmjs.com/package/@consent-kit/cli) (`consent-kit build`), which also re-exports the build-script helpers. Install this package directly only to call the compiler from your own tooling:

```sh
npm install --save-dev @consent-kit/compiler
```

Exports include `compile`, `policySnapshot`, `guardManifest`, `contentSecurityPolicy`, `describeCspDeviations`, `consentScriptTag` and `consentEmbed`.

- [Generated files](https://consent-kit.com/docs/manual/reference/generated-files/)
- [Content-Security-Policy reference](https://consent-kit.com/docs/manual/reference/content-security-policy/)
- [Build-script helpers](https://consent-kit.com/docs/manual/reference/runtime-api/#build-script-helpers)

MIT licensed.
