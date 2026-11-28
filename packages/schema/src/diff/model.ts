import type { LawfulBasis } from '../types.ts';

/** Ascending severity. A human override may move a change up this list, never down. */
export const CLASSIFICATIONS = [
  'not_material',
  'needs_confirmation',
  'material',
  'needs_review',
] as const;

/**
 * - `not_material`: changelog only.
 * - `needs_confirmation`: presumed non-material (typo, translation, metadata); a person confirms
 *   with one click.
 * - `material`: alters what the user was told. Requires a purpose version bump; re-consent for
 *   consent purposes, a notice update for the others.
 * - `needs_review`: material, and the build is blocked until a person has reviewed it.
 */
export type Classification = (typeof CLASSIFICATIONS)[number];

export function severity(classification: Classification): number {
  return CLASSIFICATIONS.indexOf(classification);
}

export function isClassification(value: unknown): value is Classification {
  return (CLASSIFICATIONS as readonly unknown[]).includes(value);
}

export function strictest(a: Classification, b: Classification): Classification {
  return severity(b) > severity(a) ? b : a;
}

/** True for `material` and `needs_review`: the classifications that force a version bump. */
export function isMaterial(classification: Classification): boolean {
  return severity(classification) >= severity('material');
}

/** Default classification of a change kind, one per column of the spec's material-change table. */
export interface ClassificationRule {
  /** Applied to affected purposes whose basis is (or was) consent. */
  consent: Classification;
  /** Applied to affected purposes on any other lawful basis. */
  nonConsent: Classification;
}

const MATERIAL = { consent: 'material', nonConsent: 'material' } as const;
const NOT_MATERIAL = { consent: 'not_material', nonConsent: 'not_material' } as const;
const REVIEW = { consent: 'needs_review', nonConsent: 'needs_review' } as const;
/** Provably meaning-neutral edit: the table's "typo or translation fix" row. */
const NEUTRAL = { consent: 'needs_confirmation', nonConsent: 'not_material' } as const;
/** Presumed non-material but not provable (new translation, internal metadata). */
const CONFIRM = { consent: 'needs_confirmation', nonConsent: 'needs_confirmation' } as const;

/**
 * Information the notice owes that consent does not rest on (who the data protection officer
 * is, which authority takes complaints): the notice of every purpose is updated, but nobody is
 * asked again, because nothing a visitor agreed to has changed. A person confirms that reading.
 */
const NOTICE = { consent: 'needs_confirmation', nonConsent: 'material' } as const;

const localizedText = {
  changed: MATERIAL,
  formatting_changed: NEUTRAL,
  locale_added: CONFIRM,
  locale_removed: NOT_MATERIAL,
} as const;

/**
 * Every change kind `diffRegistry` can emit, with its default classification per column.
 * The kind alone decides the default; the affected purposes' bases pick the column.
 */
export const CHANGE_KINDS = {
  // Registry-wide. Attributed to every purpose.
  'registry.format_version_changed': MATERIAL,
  'registry.locale_added': NOT_MATERIAL,
  'registry.locale_removed': NOT_MATERIAL,
  'registry.default_locale_changed': NOT_MATERIAL,
  'registry.unclassified_changed': MATERIAL,
  /** Name, contact, address. */
  'controller.changed': MATERIAL,
  'controller.dpo_changed': NOTICE,
  'controller.supervisory_authority_changed': NOTICE,
  'controller.eu_representative_changed': NOTICE,
  /** Internal (Art. 30 record only), but a weaker measure is not provably harmless. */
  'registry.security_measures_changed': CONFIRM,

  /** Glossary entries name ids; using an id is a `purpose.*` change of its own. */
  'data_category.added': NOT_MATERIAL,
  'data_category.removed': NOT_MATERIAL,
  'data_category.title_changed': localizedText.changed,
  'data_category.title_formatting_changed': localizedText.formatting_changed,
  'data_category.title_locale_added': localizedText.locale_added,
  'data_category.title_locale_removed': localizedText.locale_removed,
  /** The data is now declared an Art. 9 special category: the lawful basis has to be re-examined. */
  'data_category.special_flagged': REVIEW,
  /** No longer declared special: nothing proves the data itself changed. */
  'data_category.special_unflagged': REVIEW,
  'data_subject_category.added': NOT_MATERIAL,
  'data_subject_category.removed': NOT_MATERIAL,
  'data_subject_category.title_changed': localizedText.changed,
  'data_subject_category.title_formatting_changed': localizedText.formatting_changed,
  'data_subject_category.title_locale_added': localizedText.locale_added,
  'data_subject_category.title_locale_removed': localizedText.locale_removed,
  'retention_event.added': NOT_MATERIAL,
  'retention_event.removed': NOT_MATERIAL,
  'retention_event.description_changed': localizedText.changed,
  'retention_event.description_formatting_changed': localizedText.formatting_changed,
  'retention_event.description_locale_added': localizedText.locale_added,
  'retention_event.description_locale_removed': localizedText.locale_removed,

  /**
   * The Content-Security-Policy got weaker: a source was allowed, enforcement was switched to
   * report-only, or `upgrade-insecure-requests` was dropped. Says nothing new to the visitor,
   * so nobody is asked again, but a person confirms that the loosening is wanted.
   */
  'csp.loosened': CONFIRM,
  'csp.tightened': NOT_MATERIAL,
  /** `reportUri` or `reportTo`. A third-party endpoint is a declared artefact with a diff of its own. */
  'csp.reporting_changed': NOT_MATERIAL,
  'csp.reason_changed': NOT_MATERIAL,

  // Consent receipts. Attributed to the consent purposes, whose decisions they prove. Where
  // receipts go says nothing new to the visitor; keeping none, or no longer saying whether any
  // are kept, gives up the proof of every decision, so a person confirms it.
  /** An endpoint where there was none, or an opt-out. */
  'receipts.endpoint_declared': NOT_MATERIAL,
  'receipts.endpoint_changed': NOT_MATERIAL,
  /** The opt-out, where there was an endpoint or no statement. */
  'receipts.opted_out': CONFIRM,
  /** The whole section is gone (only valid without consent purposes). */
  'receipts.removed': CONFIRM,
  'receipts.opt_out_reason_changed': NOT_MATERIAL,

  // Data subject requests. Attributed to the built-in purpose `subject-requests`. Offering a way
  // to exercise a right, or more of them, takes nothing from anyone; offering less of it, keeping
  // the record longer, or sending the requester's address to another provider is presumed fine
  // but a person confirms it.
  /** The section where there was none: requests can now be sent through the form. */
  'subject_requests.added': NOT_MATERIAL,
  /** The section is gone: the form and the request records with it. */
  'subject_requests.removed': CONFIRM,
  'subject_requests.type_added': NOT_MATERIAL,
  'subject_requests.type_removed': CONFIRM,
  'subject_requests.retention_shorter': NOT_MATERIAL,
  'subject_requests.retention_longer': CONFIRM,
  /** Not provably shorter or longer, e.g. "365d" against "1y". */
  'subject_requests.retention_changed': CONFIRM,
  'subject_requests.retention_reformatted': NOT_MATERIAL,
  'subject_requests.endpoint_changed': NOT_MATERIAL,
  /** Where requests are emailed: a wrong mailbox loses them, so a person confirms. */
  'subject_requests.notify_changed': CONFIRM,
  /** A provider now receives the requester's address (it did not before). */
  'subject_requests.requester_email_added': CONFIRM,
  'subject_requests.requester_email_removed': NOT_MATERIAL,
  'subject_requests.requester_email_processor_changed': CONFIRM,
  'subject_requests.unclassified_changed': MATERIAL,

  // The imprint (provider identification under § 5 DDG). Attributed to no purpose: it is not
  // information about processing, so no notice changes and nobody is asked again.
  'imprint.added': NOT_MATERIAL,
  'imprint.removed': NOT_MATERIAL,
  /** Any field of the section, `imprint.<field>`. */
  'imprint.changed': NOT_MATERIAL,

  'purpose.added': MATERIAL,
  'purpose.removed': NOT_MATERIAL,
  'purpose.basis_changed': REVIEW,
  'purpose.title_changed': localizedText.changed,
  'purpose.title_formatting_changed': localizedText.formatting_changed,
  'purpose.title_locale_added': localizedText.locale_added,
  'purpose.title_locale_removed': localizedText.locale_removed,
  'purpose.description_changed': localizedText.changed,
  'purpose.description_formatting_changed': localizedText.formatting_changed,
  'purpose.description_locale_added': localizedText.locale_added,
  'purpose.description_locale_removed': localizedText.locale_removed,
  'purpose.data_category_added': MATERIAL,
  'purpose.data_category_removed': NOT_MATERIAL,
  'purpose.retention_longer': MATERIAL,
  'purpose.retention_shorter': NOT_MATERIAL,
  /** Not comparable (e.g. fixed vs until-withdrawn, different events). */
  'purpose.retention_changed': MATERIAL,
  /** Different spelling of the same duration. */
  'purpose.retention_reformatted': NOT_MATERIAL,
  'purpose.default_granted': MATERIAL,
  'purpose.default_denied': NOT_MATERIAL,
  /** The interest is stated where none was (only possible against a registry from before the field). */
  'purpose.legitimate_interest_added': MATERIAL,
  'purpose.legitimate_interest_removed': NOT_MATERIAL,
  'purpose.legitimate_interest_changed': localizedText.changed,
  'purpose.legitimate_interest_formatting_changed': localizedText.formatting_changed,
  'purpose.legitimate_interest_locale_added': localizedText.locale_added,
  'purpose.legitimate_interest_locale_removed': localizedText.locale_removed,
  /** `false` where nothing was stated: the notice gains a sentence, the processing is the same. */
  'purpose.adm_declared_none': CONFIRM,
  /** Automated decision-making where there was none (or none stated). */
  'purpose.adm_introduced': REVIEW,
  /** Its logic or consequences are described differently. */
  'purpose.adm_changed': MATERIAL,
  'purpose.adm_removed': NOT_MATERIAL,
  'purpose.data_subject_added': MATERIAL,
  'purpose.data_subject_removed': NOT_MATERIAL,
  /** A recipient listed under the purpose's `processors`. */
  'purpose.processor_added': MATERIAL,
  'purpose.processor_removed': NOT_MATERIAL,
  /** `processors` appears or disappears as an empty list: a statement, not a recipient. */
  'purpose.processors_stated': NOT_MATERIAL,
  'purpose.unclassified_changed': MATERIAL,

  'processor.added': MATERIAL,
  'processor.removed': NOT_MATERIAL,
  'processor.name_changed': MATERIAL,
  'processor.name_formatting_changed': NEUTRAL,
  'processor.legal_entity_changed': MATERIAL,
  'processor.legal_entity_formatting_changed': NEUTRAL,
  'processor.country_changed': MATERIAL,
  'processor.transfer_changed': MATERIAL,
  'processor.first_party_changed': MATERIAL,
  /** Processor, independent controller or joint controller: who decides what happens to the data. */
  'processor.role_changed': MATERIAL,
  /** dpaUrl, privacyUrl, subjectRequestProcess. */
  'processor.metadata_changed': CONFIRM,
  'processor.unclassified_changed': MATERIAL,

  'artefact.added': MATERIAL,
  'artefact.removed': NOT_MATERIAL,
  'artefact.kind_changed': MATERIAL,
  'artefact.purpose_added': MATERIAL,
  'artefact.purpose_removed': NOT_MATERIAL,
  'artefact.processor_added': MATERIAL,
  'artefact.processor_changed': MATERIAL,
  'artefact.processor_removed': NOT_MATERIAL,
  'artefact.description_changed': localizedText.changed,
  'artefact.description_formatting_changed': localizedText.formatting_changed,
  'artefact.description_locale_added': localizedText.locale_added,
  'artefact.description_locale_removed': localizedText.locale_removed,
  /** `src` of a script, iframe, stylesheet, font or media file; `url` of a pixel or endpoint. */
  'artefact.target_changed': MATERIAL,
  'artefact.unclassified_changed': MATERIAL,

  /** A different name, or a different pattern. */
  'cookie.matcher_changed': MATERIAL,
  /** `name` replaced by a `pattern`. */
  'cookie.matcher_broadened': MATERIAL,
  /** `pattern` replaced by a `name` the old pattern matched. */
  'cookie.matcher_narrowed': NOT_MATERIAL,
  'cookie.duration_longer': MATERIAL,
  'cookie.duration_shorter': NOT_MATERIAL,
  'cookie.duration_changed': MATERIAL,
  'cookie.duration_reformatted': NOT_MATERIAL,
  'cookie.domain_changed': MATERIAL,
  /** sameSite relaxed or unset, `secure` or `httpOnly` dropped. */
  'cookie.security_loosened': MATERIAL,
  'cookie.security_tightened': NOT_MATERIAL,

  'storage.matcher_changed': MATERIAL,
  'storage.matcher_broadened': MATERIAL,
  'storage.matcher_narrowed': NOT_MATERIAL,
  'storage.area_changed': MATERIAL,
  'storage.duration_longer': MATERIAL,
  'storage.duration_shorter': NOT_MATERIAL,
  'storage.duration_changed': MATERIAL,
  'storage.duration_reformatted': NOT_MATERIAL,
  /** A lifetime where the browser default applied before: a bound, never an extension. */
  'storage.duration_declared': NOT_MATERIAL,
  /** Back to the browser default, which for local storage and IndexedDB is "never expires". */
  'storage.duration_removed': MATERIAL,

  'collection_point.added': MATERIAL,
  'collection_point.removed': NOT_MATERIAL,
  'collection_point.description_changed': CONFIRM,
  'collection_point.title_changed': localizedText.changed,
  'collection_point.title_formatting_changed': localizedText.formatting_changed,
  'collection_point.title_locale_added': localizedText.locale_added,
  'collection_point.title_locale_removed': localizedText.locale_removed,
  'collection_point.unclassified_changed': MATERIAL,
  'collection_field.added': MATERIAL,
  'collection_field.removed': NOT_MATERIAL,
  /** Attributed to the field's new purpose. */
  'collection_field.purpose_changed': MATERIAL,
  /** Same edit, attributed to the purpose the field no longer serves. */
  'collection_field.purpose_dropped': NOT_MATERIAL,
  'collection_field.made_required': MATERIAL,
  'collection_field.made_optional': NOT_MATERIAL,
  'collection_field.notice_changed': localizedText.changed,
  'collection_field.notice_formatting_changed': localizedText.formatting_changed,
  'collection_field.notice_locale_added': localizedText.locale_added,
  'collection_field.notice_locale_removed': localizedText.locale_removed,
  /** Stated where nothing was (a registry from before the field). */
  'collection_field.provision_stated': CONFIRM,
  /** statutory, contractual or voluntary changed: the visitor was told something else. */
  'collection_field.provision_changed': MATERIAL,
  'collection_field.consequence_changed': localizedText.changed,
  'collection_field.consequence_formatting_changed': localizedText.formatting_changed,
  'collection_field.consequence_locale_added': localizedText.locale_added,
  'collection_field.consequence_locale_removed': localizedText.locale_removed,
  'collection_field.unclassified_changed': MATERIAL,
} as const satisfies Record<string, ClassificationRule>;

export type ChangeKind = keyof typeof CHANGE_KINDS;

/**
 * What a change demands for one affected purpose:
 * `human_review` (needs_review), `reconsent` (material, consent purpose),
 * `notice_update` (material, any other basis: update the Art. 13 notice and the changelog),
 * `confirmation` (needs_confirmation), `changelog` (not_material).
 */
export type Consequence =
  | 'human_review'
  | 'reconsent'
  | 'notice_update'
  | 'confirmation'
  | 'changelog';

export interface AffectedPurpose {
  id: string;
  /** Basis in the next registry, or in the previous one when the purpose was removed. */
  basis: LawfulBasis;
  /** True when the basis is consent on either side of the diff. */
  consent: boolean;
  /** Classification of the change for this purpose, after any escalation. */
  classification: Classification;
  consequence: Consequence;
}

export interface Change {
  /** `<kind>@<path>`. Unique within a diff and stable across runs; the key overrides refer to. */
  key: string;
  kind: ChangeKind;
  /** Where it changed, by id: e.g. `purposes.analytics.description.de`, `artefacts.ga.duration`. */
  path: string;
  /** Strictest classification over the affected purposes, after any escalation. */
  classification: Classification;
  /** What the compiler decided before overrides. */
  defaultClassification: Classification;
  /** True when an override raised the classification. */
  escalated: boolean;
  affectedPurposes: AffectedPurpose[];
  before: unknown;
  after: unknown;
  /** Present when the attribution or classification needs a word of explanation. */
  note?: string;
}

/** Change key to requested classification. Only escalations are honoured. */
export type Overrides = Readonly<Record<string, Classification>>;

export interface RejectedOverride {
  key: string;
  requested: unknown;
  /** The classification the change keeps. Absent when no such change exists. */
  current?: Classification;
  reason: 'downgrade' | 'unknown_change' | 'invalid_classification';
}

export interface VersionIssue {
  purposeId: string;
  code:
    | 'missing_bump'
    | 'version_decreased'
    | 'version_skipped'
    | 'unnecessary_bump'
    | 'initial_version_not_one';
  /** Errors fail the build. */
  severity: 'error' | 'warning';
  /** Absent for a purpose that is new in this diff. */
  previousVersion?: number;
  nextVersion: number;
  message: string;
}

export interface RegistryDiff {
  changes: Change[];
  /** Purposes present on both sides with at least one material (or needs_review) change. */
  purposesNeedingBump: string[];
  /** Subset of `purposesNeedingBump` whose `version` did not increase. Fails the build. */
  missingVersionBumps: string[];
  /** Purposes whose `version` increased without a material change. A warning. */
  unnecessaryBumps: string[];
  /** Every version problem, including versions that went down or skipped a number. */
  versionIssues: VersionIssue[];
  /** A consent purpose was added or materially changed. v1 re-asks all consent purposes. */
  reconsentRequired: boolean;
  /** At least one change is `needs_review`: the build waits for a person. */
  blocked: boolean;
  rejectedOverrides: RejectedOverride[];
}
