---
'@consent-kit/schema': minor
'@consent-kit/compiler': minor
'@consent-kit/documents': minor
---

Validation runs under a strict Content-Security-Policy (no eval). The registry schema is now compiled ahead of time into a standalone validator that ships with `@consent-kit/schema`, so `parseRegistry` and `validateRegistry` no longer build code with `new Function` at run time and work in a browser page whose `script-src` has no `'unsafe-eval'`. Errors, paths and messages are unchanged, and `ajv` is no longer a runtime dependency.

`@consent-kit/compiler` and `@consent-kit/documents` no longer import `node:crypto`: the policy hash and the phrase hashes come from a synchronous SHA-256 in `@consent-kit/schema` (`sha256Hex`), with the same values as before. Compiling a registry and writing its documents now also works in a browser.
