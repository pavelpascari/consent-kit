# @consent-kit/compiler

## 0.2.1

### Patch Changes

- Updated dependencies [e9e540c]
  - @consent-kit/schema@0.2.1

## 0.2.0

### Minor Changes

- 613320f: Validation runs under a strict Content-Security-Policy (no eval). The registry schema is now compiled ahead of time into a standalone validator that ships with `@consent-kit/schema`, so `parseRegistry` and `validateRegistry` no longer build code with `new Function` at run time and work in a browser page whose `script-src` has no `'unsafe-eval'`. Errors, paths and messages are unchanged, and `ajv` is no longer a runtime dependency.

  `@consent-kit/compiler` and `@consent-kit/documents` no longer import `node:crypto`: the policy hash and the phrase hashes come from a synchronous SHA-256 in `@consent-kit/schema` (`sha256Hex`), with the same values as before. Compiling a registry and writing its documents now also works in a browser.

### Patch Changes

- Updated dependencies [613320f]
- Updated dependencies [3bba60a]
  - @consent-kit/schema@0.2.0
