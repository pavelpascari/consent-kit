# Documentation plan (working file, to be removed)

The information architecture of `docs/`. Ground truth is the code; every page is written from the source files named in the last column of the page tables, not from the READMEs.

## Audiences

| Audience | What they come for | What they already know |
| --- | --- | --- |
| **Developer** integrating consent-kit into a site | Wire the generated files into a build, pass the audit, keep CI green | Web development, a bundler, HTTP headers. Not GDPR. |
| **Product owner** declaring purposes | Decide what the site does with data and say it in the registry; understand when visitors are asked again | The product. Some privacy vocabulary. Not YAML tooling. |
| **Lawyer** reviewing phrases and documents | Know which sentences are generated, which are reviewed, what the tool claims and what it does not | Data protection law. Not the codebase. |
| **Contributor** adding a preset | The sourcing rule, the preset format, versioning, the fixture | TypeScript, the vendor's documentation. |
| **Operator** running the receipt endpoint | Deploy, key handling, what is stored, status codes, retention and erasure | Cloudflare Workers or another Fetch runtime. |

## Split

A Diátaxis-like split, kept loose: one tutorial, concept pages that explain why, task guides that assume the concepts, and reference pages that are complete and dry. The FAQ sits outside the four because its job is to say what the tool does and does not establish.

Sidebar order: `index`, `getting-started`, `concepts/`, `guides/`, `reference/`, `faq`. Pages carry `sidebar.order` frontmatter; the top-level order of the folders has to be set where the folder is mounted (`externalDocs[].order`).

## Pages

### Top level

| Page | One line |
| --- | --- |
| `index.md` | What consent-kit is, the pipeline in one diagram, the map of the docs, reading paths per audience. |
| `getting-started.md` | Tutorial: a static site from an empty folder to a passing audit and a first release. |
| `faq.md` | FAQ and compliance notes: tool, not legal advice; what it establishes and what it does not. |

### Concepts

| Page | One line |
| --- | --- |
| `concepts/registry-model.md` | Purposes and lawful bases, processors, artefacts, collection points, glossaries; what "declared" means. |
| `concepts/runtime-consent-flow.md` | Banner, script tags, guard, storage facade, embeds, CSP; why the CSP is the real boundary. |
| `concepts/material-changes.md` | Policy hash, classifications, purpose versions, revision, lock, review file, release history, re-consent. |
| `concepts/receipts.md` | What a receipt is, what is sent and stored, what it proves and what it does not. |
| `concepts/global-privacy-control.md` | How the GPC signal is treated by the banner, the receipts and the audit. |
| `concepts/documents-and-phrase-review.md` | The generated documents, the phrase library, draft and reviewed, overrides, gaps. |
| `concepts/threat-model-and-limits.md` | What each layer stops, what none stops, every known limit. |

### Guides

| Page | One line |
| --- | --- |
| `guides/add-a-vendor-with-a-preset.md` | Adopt a preset, bind its purpose, rename, exclude, override, upgrade. |
| `guides/write-a-registry-entry.md` | Declare a purpose, a processor and each artefact kind by hand; fix the usual validation errors. |
| `guides/loosen-the-csp.md` | Add a `csp.allow` entry with a reason, roll out with report-only, confirm the change. |
| `guides/embed-an-iframe.md` | Declare the iframe, render the placeholder with `consentEmbed`, activate it with `syncEmbeds`. |
| `guides/migrate-to-the-storage-facade.md` | Turn on `@consent-kit/no-raw-storage`, declare keys, replace raw `localStorage` and `document.cookie`. |
| `guides/run-the-audit-in-ci.md` | Install the audit, serve the built site, run it in CI, read the report, write an exercise file. |
| `guides/release-a-policy-change.md` | Edit, `check`, bump versions, acknowledge, `build`, `docs`, `release`, redeploy. |
| `guides/record-a-legal-review.md` | Export the phrases, get them reviewed, record the review against the text hash; project overrides. |
| `guides/deploy-the-receipt-endpoint.md` | The Worker, D1, the HMAC key, origins, the migration, redeploying after a release. |
| `guides/opt-out-of-receipts.md` | Declare the opt-out, what is reported from then on, what you give up. |
| `guides/contribute-a-preset.md` | The sourcing rule, the definition, the fixture, draft to verified, versioning, the checklist. |

### Reference

| Page | One line |
| --- | --- |
| `reference/registry.md` | Every registry field: type, required, default, what it changes downstream. From `types.ts` and `schema.ts`. |
| `reference/validation-rules.md` | Every rule id: what it means and how to fix it. From `errors.ts`, `rules.ts`, `validate.ts`. |
| `reference/change-classifications.md` | The four classifications and every change kind with its default per basis. From `diff/model.ts`. |
| `reference/cli.md` | Every command and flag, exit codes, the `--json` report, findings. From `cli.ts`, `report.ts`. |
| `reference/generated-files.md` | Every file `build` and `docs` write and what each is for. |
| `reference/project-files.md` | `privacy.lock.json`, `privacy.review.json`, `privacy.documents.json`: formats and who writes them. |
| `reference/content-security-policy.md` | The generated policy, which artefact kind feeds which directive, deviations, `csp.json`. |
| `reference/runtime-api.md` | Guard modes and options, the storage facade, script tags, embeds. |
| `reference/eslint-plugin.md` | `@consent-kit/no-raw-storage`: what it reports, options, the recommended config. |
| `reference/audit.md` | The audit command, its flags and exit codes, every check, the report. |
| `reference/receipts-and-server.md` | Receipt JSON, receipt manifest, `createReceiptHandler`, HTTP status codes, the D1 table. |
| `reference/presets.md` | The `presets` entry, the catalogue, preset rules and warnings, the preset definition format. |
| `reference/documents.md` | Each generated document, the documents report, gaps, the phrase API. |

## Reading paths

- **Developer:** `index` → `getting-started` → `concepts/registry-model` → `concepts/runtime-consent-flow` → `guides/write-a-registry-entry`, `guides/add-a-vendor-with-a-preset`, `guides/migrate-to-the-storage-facade`, `guides/embed-an-iframe`, `guides/loosen-the-csp` → `guides/run-the-audit-in-ci` → `guides/release-a-policy-change`; keep `reference/cli`, `reference/validation-rules` and `reference/generated-files` at hand.
- **Product owner:** `index` → `concepts/registry-model` → `concepts/material-changes` → `guides/write-a-registry-entry` (purposes section) → `guides/release-a-policy-change` → `reference/change-classifications` → `faq`.
- **Lawyer:** `faq` → `concepts/documents-and-phrase-review` → `guides/record-a-legal-review` → `reference/documents` → `concepts/registry-model` → `concepts/receipts` → `concepts/threat-model-and-limits`.
- **Preset contributor:** `guides/add-a-vendor-with-a-preset` → `guides/contribute-a-preset` → `reference/presets` → `reference/change-classifications` (the major-version rule) → `reference/audit` (fixtures).
- **Operator:** `concepts/receipts` → `guides/deploy-the-receipt-endpoint` → `reference/receipts-and-server` → `concepts/global-privacy-control` → `concepts/threat-model-and-limits` → `guides/opt-out-of-receipts`.

## Conventions

- First line is the `#` title; the first paragraph is the page description, so it is one or two plain sentences that say what the page covers.
- Links between pages are relative `.md` paths.
- Examples come from `packages/schema/fixtures/vacation-planner.registry.yaml` or `examples/static-site`; command output is pasted from real runs.
- Second person in guides and the tutorial. No marketing tone. Alerts (`> [!NOTE]`, `> [!WARNING]`) only for things a reader must not miss.
- Nothing is documented that was not confirmed in the code.
