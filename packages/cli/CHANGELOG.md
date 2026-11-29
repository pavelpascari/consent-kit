# @consent-kit/cli

## 0.2.1

### Patch Changes

- Updated dependencies [e9e540c]
  - @consent-kit/schema@0.2.1
  - @consent-kit/compiler@0.2.1
  - @consent-kit/documents@0.2.1
  - @consent-kit/guard@0.2.1
  - @consent-kit/presets@0.2.1
  - @consent-kit/storage@0.2.1

## 0.2.0

### Minor Changes

- 3bba60a: Add an imprint ("Impressum", § 5 DDG and § 18 (2) MStV). A new optional top-level `imprint` block in the registry holds what an imprint needs beyond the controller's name, address and email: `legalForm`, `representedBy`, `phone`, `contactForm`, `register` (`type`, `court`, `number`), `vatId`, `businessId` and `editorialResponsible` (`name`, `address`). With it, the validator requires `controller.address` (`imprint/missing-controller-address`) and an email address in `controller.contact` (`imprint/contact-not-email`), and checks the phone number, contact form URL and VAT ID. `consent-kit docs` then writes `imprint.<locale>.md` in English and German from new, unreviewed phrases, with the usual stamp, draft banner and footer, and `--check` covers it. Without a phone number or contact form the documents report the advisory gap `imprint_second_contact_missing`. Changes to the section are classified `imprint.added`, `imprint.removed` and `imprint.changed`: not material, attributed to no purpose.

### Patch Changes

- Updated dependencies [613320f]
- Updated dependencies [3bba60a]
  - @consent-kit/schema@0.2.0
  - @consent-kit/compiler@0.2.0
  - @consent-kit/documents@0.2.0
  - @consent-kit/guard@0.2.0
  - @consent-kit/presets@0.2.0
  - @consent-kit/storage@0.2.0
