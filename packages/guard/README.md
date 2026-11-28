# @consent-kit/guard

The browser runtime guard of consent-kit. It checks cookie, storage, script and iframe writes against the registry and the visitor's current consent. In its default mode, `enforce`, it blocks a write the registry does not declare and reports it, and blocks a declared write whose consent is missing.

`consent-kit build` writes it as an inline `<head>` script, `guard.inline.js`, whose hash the generated Content-Security-Policy admits; most projects need nothing else. This package is for setups that render the guard themselves or bundle it:

```sh
npm install @consent-kit/guard
```

- `renderInlineGuard(options)` returns the inline script text.
- `installGuard(options)` installs the guard from bundled code.
- `isGuardViolation(error)` tells a guard violation from other errors.

- [Runtime API: the guard](https://consent-kit.com/docs/manual/reference/runtime-api/#the-guard)
- [Runtime consent flow](https://consent-kit.com/docs/manual/concepts/runtime-consent-flow/)

MIT licensed.
