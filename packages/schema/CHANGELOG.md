# @consent-kit/schema

## 0.2.1

### Patch Changes

- e9e540c: The registry validator accepts the `imprint` section. In 0.2.0 the precompiled validator that ships with `@consent-kit/schema` was generated before the imprint was added to the schema, so `consent-kit check` and `parseRegistry` refused an `imprint` block as `schema/unknown-property`, and the imprint documents could not be generated.

## 0.2.0

### Minor Changes

- 613320f: Validation runs under a strict Content-Security-Policy (no eval). The registry schema is now compiled ahead of time into a standalone validator that ships with `@consent-kit/schema`, so `parseRegistry` and `validateRegistry` no longer build code with `new Function` at run time and work in a browser page whose `script-src` has no `'unsafe-eval'`. Errors, paths and messages are unchanged, and `ajv` is no longer a runtime dependency.

  `@consent-kit/compiler` and `@consent-kit/documents` no longer import `node:crypto`: the policy hash and the phrase hashes come from a synchronous SHA-256 in `@consent-kit/schema` (`sha256Hex`), with the same values as before. Compiling a registry and writing its documents now also works in a browser.

- 3bba60a: Add an imprint ("Impressum", § 5 DDG and § 18 (2) MStV). A new optional top-level `imprint` block in the registry holds what an imprint needs beyond the controller's name, address and email: `legalForm`, `representedBy`, `phone`, `contactForm`, `register` (`type`, `court`, `number`), `vatId`, `businessId` and `editorialResponsible` (`name`, `address`). With it, the validator requires `controller.address` (`imprint/missing-controller-address`) and an email address in `controller.contact` (`imprint/contact-not-email`), and checks the phone number, contact form URL and VAT ID. `consent-kit docs` then writes `imprint.<locale>.md` in English and German from new, unreviewed phrases, with the usual stamp, draft banner and footer, and `--check` covers it. Without a phone number or contact form the documents report the advisory gap `imprint_second_contact_missing`. Changes to the section are classified `imprint.added`, `imprint.removed` and `imprint.changed`: not material, attributed to no purpose.
