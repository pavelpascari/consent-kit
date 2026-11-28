import type { PresetReport } from './presets/types.ts';
import type { Registry } from './types.ts';

/**
 * Every rule the validator can report, with a one-line summary.
 * Codes are stable: tools and tests may match on them.
 */
export const RULES = {
  'yaml/syntax': 'The file is not well-formed YAML.',

  'schema/type': 'A value has the wrong JSON type.',
  'schema/required': 'A required field is missing.',
  'schema/unknown-property': 'A field is not part of the registry format.',
  'schema/enum': 'A value is not one of the allowed options.',
  'schema/format': 'A value does not have the expected shape.',
  'schema/id-format': 'An id is not lowercase kebab/snake case.',
  'schema/exactly-one-of': 'Exactly one of two alternative fields must be set.',

  'id/duplicate': 'Two entries of the same kind share an id.',
  'collection-point/duplicate-field': 'A collection point declares the same field name twice.',

  'artefact/no-purpose': 'An artefact is not bound to any purpose.',
  'artefact/unknown-purpose': 'An artefact references a purpose that is not declared.',
  'artefact/unknown-processor': 'An artefact references a processor that is not declared.',
  'artefact/third-party-without-processor': 'A third-party artefact has no processor.',
  'artefact/invalid-pattern': 'A `pattern` is not a valid regular expression.',
  'artefact/unsupported-url': 'An artefact URL is not an http(s) URL or a site-relative path, or is written in a way browsers read differently.',
  'artefact/consent-not-enforceable': 'A stylesheet, font or media file is bound to a consent purpose, which nothing can enforce.',
  'script/multiple-consent-purposes': 'A script is bound to more than one consent purpose.',
  'cookie/invalid-duration': 'A cookie duration is not "session" or "<n>d".',
  'storage/invalid-duration': 'A storage duration is not "persistent" or "<n>d".',

  'controller/dpo-not-stated': 'The controller neither names a data protection officer nor states that there is none.',
  'controller/missing-supervisory-authority': 'The controller names no supervisory authority.',

  'collection-field/no-purpose': 'A collection-point field has no purpose.',
  'collection-field/unknown-purpose': 'A collection-point field references a purpose that is not declared.',
  'collection-field/missing-provision': 'A collection-point field does not say whether providing it is statutory, contractual or voluntary.',
  'collection-field/missing-consequence': 'A statutory or contractual field does not say what happens when it is not provided.',

  'purpose/consent-default-not-denied': 'A consent purpose defaults to anything other than "denied".',
  'purpose/default-on-non-consent': '`default` is set on a purpose whose basis is not consent.',
  'purpose/invalid-retention': 'A retention value is not one of the supported forms.',
  'purpose/reserved-id': 'A purpose uses an id the banner reserves for itself.',
  'purpose/vague-text': 'A consent purpose is described only by a stock vague phrase.',
  'purpose/missing-legitimate-interest': 'A purpose based on legitimate interests does not state the interest.',
  'purpose/legitimate-interest-on-other-basis': '`legitimateInterest` is set on a purpose whose basis is not legitimate_interest.',
  'purpose/adm-not-stated': 'A purpose does not state whether automated decision-making takes place.',
  'purpose/missing-data-subjects': 'A purpose names no category of data subjects.',
  'purpose/unknown-processor': 'A purpose references a processor that is not declared.',
  'purpose/unknown-data-category': 'A purpose uses a data category that the `dataCategories` map does not declare.',
  'purpose/unknown-data-subject': 'A purpose uses a data subject category that the `dataSubjectCategories` map does not declare.',
  'purpose/unknown-retention-event': 'A retention refers to an event that the `retentionEvents` map does not declare.',

  'processor/missing-transfer-mechanism': 'A processor outside the EU/EEA has no transfer mechanism.',
  'processor/unreferenced': 'A processor is used by no artefact and listed by no purpose.',

  'csp/unknown-directive': 'A `csp.allow` entry names a directive consent-kit does not generate.',
  'csp/invalid-source': 'A `csp.allow` source is not a well-formed CSP source expression.',
  'csp/redundant-source': 'A `csp.allow` source is `\'none\'` or repeats what another entry already allows.',
  'csp/invalid-report-uri': '`csp.reportUri` is not an http(s) URL or a site-relative path, or is written in a way browsers read differently.',
  'csp/undeclared-report-endpoint': '`csp.reportUri` points at a third party that no endpoint artefact declares.',

  'receipts/not-stated': 'A purpose is based on consent, but the registry does not say where consent receipts go or that it keeps none.',
  'receipts/invalid-endpoint': '`receipts.endpoint` is not an https URL or a site-relative path, or is written in a way browsers read differently.',
  'receipts/undeclared-endpoint': '`receipts.endpoint` points at a third party that no endpoint artefact declares.',
  'receipts/endpoint-needs-consent': 'The endpoint artefact that declares `receipts.endpoint` is bound to a consent purpose, so a rejection could not be recorded.',
  'receipts/vague-reason': 'The reason given for `receipts.optOut` is a stock phrase that says nothing.',

  'subject-requests/endpoint-not-same-origin': '`subjectRequests.endpoint` is not a site-relative path, so the browser would not send the consent cookie with a request.',
  'subject-requests/unknown-type': '`subjectRequests.types` lists a request type consent-kit does not know.',
  'subject-requests/retention-format': '`subjectRequests.retention` is not a number of days or years ("<n>d" or "<n>y").',
  'subject-requests/unknown-processor': '`subjectRequests.requesterEmail.processor` is not a declared processor.',
  'subject-requests/invalid-notify': '`subjectRequests.notify` is not an email address.',
  'subject-requests/purpose-id-taken': 'A purpose uses the id of the built-in purpose that `subjectRequests` adds.',

  'imprint/missing-controller-address': '`imprint` is declared, but the controller has no postal address, which an imprint must state.',
  'imprint/contact-not-email': '`imprint` is declared, but `controller.contact` is not an email address, which an imprint must state.',
  'imprint/invalid-phone': '`imprint.phone` is not a telephone number.',
  'imprint/invalid-contact-form': '`imprint.contactForm` is not an http(s) URL or a site-relative path, or is written in a way browsers read differently.',
  'imprint/invalid-vat-id': '`imprint.vatId` is not a VAT identification number: a country prefix and 2 to 13 letters or digits, without spaces.',

  'locale/default-not-declared': '`defaultLocale` is not listed in `locales`.',
  'locale/missing-text': 'A localized text lacks a declared locale.',
  'locale/undeclared-text': 'A localized text uses a locale that is not declared.',

  'preset/unresolved': 'The registry uses presets but no preset catalogue was given to the validator.',
  'preset/unknown': 'A `presets` entry names a preset or a version the catalogue does not have.',
  'preset/purpose': 'A preset purpose slot is unmapped, unknown, or mapped to an undeclared purpose.',
  'preset/parameter': 'A preset parameter is missing, unknown or of the wrong shape.',
  'preset/id-collision': 'An id a preset expands to is already used by another entry.',
  'preset/override': 'An `ids`, `exclude` or `overrides` entry does not match the preset.',
} as const;

export type RuleCode = keyof typeof RULES;

export interface ValidationError {
  /** Stable machine-readable code; see `RULES`. */
  rule: RuleCode;
  /** JSON pointer into the registry, e.g. "/artefacts/2/processor". "" is the document root. */
  path: string;
  /** What is wrong and how to fix it. */
  message: string;
  /** 1-based source position. Only set by `parseRegistry`, when the path resolves to a YAML node. */
  line?: number;
  column?: number;
}

export type ValidationResult =
  | {
      ok: true;
      /** Always a plain registry: presets, when used, are already expanded into it. */
      registry: Registry;
      /** Present when the source used presets: where the expanded entries came from. */
      presets?: PresetReport;
    }
  | { ok: false; errors: ValidationError[] };
