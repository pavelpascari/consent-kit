import { isMaterial } from '@consent-kit/schema';
import type { Artefact, Change, ChangeKind, LawfulBasis, LocalizedText, Registry, RegistryDiff } from '@consent-kit/schema';
import { BASIS_ORDER, createCollector, createDoc, resolveLocales, type CommonOptions, type Doc, type GeneratedDocuments, type Meta, type Shared } from './context.ts';
import { jsonFile, mdCode, sortKeys } from './internal.ts';
import { checkOverrides } from './phrases/phrases.ts';

export interface ChangelogSource {
  /** The classified changes between the last released registry and this one (`diffRegistry`). */
  diff: RegistryDiff;
  /** Policy hash of the last released registry. */
  previousPolicyHash?: string;
}

export interface ChangelogOptions extends CommonOptions, ChangelogSource {}

/** What visitors are told about one release, in one locale. Feeds the "what changed" page and the re-ask prompt. */
export interface ChangelogEntry {
  _meta: Meta;
  previousPolicyHash: string | null;
  /** Visitors are asked for consent again. Taken from the diff, never decided here. */
  reconsentRequired: boolean;
  /** The sentence that says whether visitors are asked again. */
  summary: string;
  /** Changes the diff classified as `material` or `needs_review`. */
  material: string[];
  /** Changes the diff classified as `not_material` or `needs_confirmation`. */
  other: string[];
}

export interface GeneratedChangelog extends GeneratedDocuments {
  /** Registry locale → the entry, as written to `changelog-entry.<locale>.json`. */
  entries: Record<string, ChangelogEntry>;
}

type Topic =
  | 'purpose_added'
  | 'purpose_removed'
  | 'basis_changed'
  | 'purpose_text_changed'
  | 'editorial'
  | 'data_category_added'
  | 'data_category_removed'
  | 'retention_changed'
  | 'default_changed'
  | 'controller_changed'
  | 'processor_added'
  | 'processor_removed'
  | 'processor_changed'
  | 'processor_transfer_changed'
  | 'artefact_added'
  | 'artefact_removed'
  | 'artefact_changed'
  | 'collection_added'
  | 'collection_removed'
  | 'collection_changed'
  | 'locales_changed'
  | 'security_policy_changed'
  | 'consent_records_changed'
  | 'subject_requests_changed'
  | 'imprint_changed'
  | 'contacts_changed'
  | 'glossary_changed'
  | 'special_category_changed'
  | 'adm_changed'
  | 'data_subjects_changed'
  | 'purpose_recipient_added'
  | 'purpose_recipient_removed'
  | 'other';

/** Which sentence tells visitors about each kind of change. Exhaustive: a new change kind does not compile without one. */
export const CHANGE_TOPICS: Readonly<Record<ChangeKind, Topic>> = {
  'registry.format_version_changed': 'other',
  'registry.locale_added': 'locales_changed',
  'registry.locale_removed': 'locales_changed',
  'registry.default_locale_changed': 'locales_changed',
  'registry.unclassified_changed': 'other',
  'controller.changed': 'controller_changed',
  'csp.loosened': 'security_policy_changed',
  'csp.tightened': 'security_policy_changed',
  'csp.reporting_changed': 'security_policy_changed',
  'csp.reason_changed': 'editorial',
  'receipts.endpoint_declared': 'consent_records_changed',
  'receipts.endpoint_changed': 'editorial',
  'receipts.opted_out': 'consent_records_changed',
  'receipts.removed': 'consent_records_changed',
  'receipts.opt_out_reason_changed': 'editorial',
  'subject_requests.added': 'subject_requests_changed',
  'subject_requests.removed': 'subject_requests_changed',
  'subject_requests.type_added': 'subject_requests_changed',
  'subject_requests.type_removed': 'subject_requests_changed',
  'subject_requests.retention_shorter': 'subject_requests_changed',
  'subject_requests.retention_longer': 'subject_requests_changed',
  'subject_requests.retention_changed': 'subject_requests_changed',
  'subject_requests.retention_reformatted': 'editorial',
  'subject_requests.endpoint_changed': 'editorial',
  'subject_requests.notify_changed': 'editorial',
  'subject_requests.requester_email_added': 'subject_requests_changed',
  'subject_requests.requester_email_removed': 'subject_requests_changed',
  'subject_requests.requester_email_processor_changed': 'subject_requests_changed',
  'subject_requests.unclassified_changed': 'subject_requests_changed',
  'imprint.added': 'imprint_changed',
  'imprint.removed': 'imprint_changed',
  'imprint.changed': 'imprint_changed',
  'controller.dpo_changed': 'contacts_changed',
  'controller.supervisory_authority_changed': 'contacts_changed',
  'controller.eu_representative_changed': 'contacts_changed',
  'registry.security_measures_changed': 'other',

  'data_category.added': 'editorial',
  'data_category.removed': 'editorial',
  'data_category.title_changed': 'glossary_changed',
  'data_category.title_formatting_changed': 'editorial',
  'data_category.title_locale_added': 'editorial',
  'data_category.title_locale_removed': 'editorial',
  'data_category.special_flagged': 'special_category_changed',
  'data_category.special_unflagged': 'special_category_changed',
  'data_subject_category.added': 'editorial',
  'data_subject_category.removed': 'editorial',
  'data_subject_category.title_changed': 'glossary_changed',
  'data_subject_category.title_formatting_changed': 'editorial',
  'data_subject_category.title_locale_added': 'editorial',
  'data_subject_category.title_locale_removed': 'editorial',
  'retention_event.added': 'editorial',
  'retention_event.removed': 'editorial',
  'retention_event.description_changed': 'glossary_changed',
  'retention_event.description_formatting_changed': 'editorial',
  'retention_event.description_locale_added': 'editorial',
  'retention_event.description_locale_removed': 'editorial',

  'purpose.added': 'purpose_added',
  'purpose.removed': 'purpose_removed',
  'purpose.basis_changed': 'basis_changed',
  'purpose.title_changed': 'purpose_text_changed',
  'purpose.title_formatting_changed': 'editorial',
  'purpose.title_locale_added': 'editorial',
  'purpose.title_locale_removed': 'editorial',
  'purpose.description_changed': 'purpose_text_changed',
  'purpose.description_formatting_changed': 'editorial',
  'purpose.description_locale_added': 'editorial',
  'purpose.description_locale_removed': 'editorial',
  'purpose.data_category_added': 'data_category_added',
  'purpose.data_category_removed': 'data_category_removed',
  'purpose.retention_longer': 'retention_changed',
  'purpose.retention_shorter': 'retention_changed',
  'purpose.retention_changed': 'retention_changed',
  'purpose.retention_reformatted': 'editorial',
  'purpose.default_granted': 'default_changed',
  'purpose.default_denied': 'default_changed',
  'purpose.legitimate_interest_added': 'purpose_text_changed',
  'purpose.legitimate_interest_removed': 'purpose_text_changed',
  'purpose.legitimate_interest_changed': 'purpose_text_changed',
  'purpose.legitimate_interest_formatting_changed': 'editorial',
  'purpose.legitimate_interest_locale_added': 'editorial',
  'purpose.legitimate_interest_locale_removed': 'editorial',
  'purpose.adm_declared_none': 'adm_changed',
  'purpose.adm_introduced': 'adm_changed',
  'purpose.adm_changed': 'adm_changed',
  'purpose.adm_removed': 'adm_changed',
  'purpose.data_subject_added': 'data_subjects_changed',
  'purpose.data_subject_removed': 'data_subjects_changed',
  'purpose.processor_added': 'purpose_recipient_added',
  'purpose.processor_removed': 'purpose_recipient_removed',
  'purpose.processors_stated': 'editorial',
  'purpose.unclassified_changed': 'other',

  'processor.added': 'processor_added',
  'processor.removed': 'processor_removed',
  'processor.name_changed': 'processor_changed',
  'processor.name_formatting_changed': 'editorial',
  'processor.legal_entity_changed': 'processor_changed',
  'processor.legal_entity_formatting_changed': 'editorial',
  'processor.country_changed': 'processor_transfer_changed',
  'processor.transfer_changed': 'processor_transfer_changed',
  'processor.first_party_changed': 'processor_changed',
  'processor.role_changed': 'processor_changed',
  'processor.metadata_changed': 'processor_changed',
  'processor.unclassified_changed': 'processor_changed',

  'artefact.added': 'artefact_added',
  'artefact.removed': 'artefact_removed',
  'artefact.kind_changed': 'artefact_changed',
  'artefact.purpose_added': 'artefact_changed',
  'artefact.purpose_removed': 'artefact_changed',
  'artefact.processor_added': 'artefact_changed',
  'artefact.processor_changed': 'artefact_changed',
  'artefact.processor_removed': 'artefact_changed',
  'artefact.description_changed': 'artefact_changed',
  'artefact.description_formatting_changed': 'editorial',
  'artefact.description_locale_added': 'editorial',
  'artefact.description_locale_removed': 'editorial',
  'artefact.target_changed': 'artefact_changed',
  'artefact.unclassified_changed': 'artefact_changed',

  'cookie.matcher_changed': 'artefact_changed',
  'cookie.matcher_broadened': 'artefact_changed',
  'cookie.matcher_narrowed': 'artefact_changed',
  'cookie.duration_longer': 'artefact_changed',
  'cookie.duration_shorter': 'artefact_changed',
  'cookie.duration_changed': 'artefact_changed',
  'cookie.duration_reformatted': 'editorial',
  'cookie.domain_changed': 'artefact_changed',
  'cookie.security_loosened': 'artefact_changed',
  'cookie.security_tightened': 'artefact_changed',

  'storage.matcher_changed': 'artefact_changed',
  'storage.matcher_broadened': 'artefact_changed',
  'storage.matcher_narrowed': 'artefact_changed',
  'storage.area_changed': 'artefact_changed',
  'storage.duration_longer': 'artefact_changed',
  'storage.duration_shorter': 'artefact_changed',
  'storage.duration_changed': 'artefact_changed',
  'storage.duration_reformatted': 'editorial',
  'storage.duration_declared': 'artefact_changed',
  'storage.duration_removed': 'artefact_changed',

  'collection_point.added': 'collection_added',
  'collection_point.removed': 'collection_removed',
  'collection_point.description_changed': 'collection_changed',
  'collection_point.title_changed': 'collection_changed',
  'collection_point.title_formatting_changed': 'editorial',
  'collection_point.title_locale_added': 'editorial',
  'collection_point.title_locale_removed': 'editorial',
  'collection_point.unclassified_changed': 'collection_changed',
  'collection_field.added': 'collection_added',
  'collection_field.removed': 'collection_removed',
  'collection_field.purpose_changed': 'collection_changed',
  'collection_field.purpose_dropped': 'collection_changed',
  'collection_field.made_required': 'collection_changed',
  'collection_field.made_optional': 'collection_changed',
  'collection_field.notice_changed': 'collection_changed',
  'collection_field.notice_formatting_changed': 'editorial',
  'collection_field.notice_locale_added': 'editorial',
  'collection_field.notice_locale_removed': 'editorial',
  'collection_field.provision_stated': 'collection_changed',
  'collection_field.provision_changed': 'collection_changed',
  'collection_field.consequence_changed': 'collection_changed',
  'collection_field.consequence_formatting_changed': 'editorial',
  'collection_field.consequence_locale_added': 'editorial',
  'collection_field.consequence_locale_removed': 'editorial',
  'collection_field.unclassified_changed': 'collection_changed',
};

/** Change kinds whose path ends in the locale of the one text that changed. */
const PER_LOCALE_TEXT =
  /^(purpose\.(title|description|legitimate_interest)|artefact\.description|collection_point\.title|collection_field\.(notice|consequence)|data_category\.title|data_subject_category\.title|retention_event\.description)_(changed|formatting_changed|locale_added|locale_removed)$/;

/** Topics that already name a purpose, or concern every purpose: no "purposes affected" suffix. */
const NO_SUFFIX: ReadonlySet<Topic> = new Set<Topic>([
  'purpose_added',
  'purpose_removed',
  'basis_changed',
  'purpose_text_changed',
  'editorial',
  'data_category_added',
  'data_category_removed',
  'retention_changed',
  'default_changed',
  'controller_changed',
  'locales_changed',
  'security_policy_changed',
  'consent_records_changed',
  'subject_requests_changed',
  'imprint_changed',
  'contacts_changed',
  'glossary_changed',
  'special_category_changed',
  'adm_changed',
  'data_subjects_changed',
  'purpose_recipient_added',
  'purpose_recipient_removed',
  'other',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function artefactLabel(artefact: Partial<Artefact> & Record<string, unknown>, fallback: string): string {
  for (const key of ['name', 'key', 'pattern', 'src', 'url']) {
    const value = artefact[key];
    if (typeof value === 'string') return value;
  }
  return fallback;
}

function sentence(doc: Doc, change: Change): string {
  const { t } = doc;
  const topic = CHANGE_TOPICS[change.kind] ?? 'other';
  const id = change.path.split('.')[1] ?? '';
  const removed = isRecord(change.before) ? change.before : undefined;

  const purposeTitle = () => {
    if (doc.purpose(id)) return doc.purposeTitle(id);
    const title = removed?.title as LocalizedText | undefined;
    return (isRecord(title) ? title[doc.locale] : undefined) ?? id;
  };
  const processorName = () => doc.processor(id)?.name ?? (typeof removed?.name === 'string' ? removed.name : id);
  const artefact = () => {
    const current = doc.registry.artefacts.find((candidate) => candidate.id === id) as (Artefact & Record<string, unknown>) | undefined;
    const source = current ?? (removed?.id === id ? (removed as Partial<Artefact> & Record<string, unknown>) : undefined);
    return mdCode(source ? artefactLabel(source, id) : id);
  };
  const basis = (value: unknown) => ((BASIS_ORDER as readonly unknown[]).includes(value) ? t(`basis.${value as LawfulBasis}`) : String(value));

  let text: string;
  switch (topic) {
    case 'purpose_added':
      text = t('change.purpose_added', { purpose: purposeTitle() });
      break;
    case 'purpose_removed':
      text = t('change.purpose_removed', { purpose: purposeTitle() });
      break;
    case 'basis_changed':
      text = t('change.basis_changed', { purpose: purposeTitle(), before: basis(change.before), after: basis(change.after) });
      break;
    case 'purpose_text_changed':
      text = t('change.purpose_text_changed', { purpose: purposeTitle() });
      break;
    case 'data_category_added':
      text = t('change.data_category_added', { purpose: purposeTitle(), category: doc.dataCategory(String(change.after)) });
      break;
    case 'data_category_removed':
      text = t('change.data_category_removed', { purpose: purposeTitle(), category: doc.dataCategory(String(change.before)) });
      break;
    case 'retention_changed':
      text = t('change.retention_changed', { purpose: purposeTitle(), before: doc.retention(String(change.before)), after: doc.retention(String(change.after)) });
      break;
    case 'default_changed':
      text = t('change.default_changed', { purpose: purposeTitle() });
      break;
    case 'adm_changed':
      text = t('change.adm_changed', { purpose: purposeTitle() });
      break;
    case 'data_subjects_changed':
      text = t('change.data_subjects_changed', { purpose: purposeTitle() });
      break;
    case 'purpose_recipient_added':
    case 'purpose_recipient_removed': {
      const processorId = String(change.after ?? change.before);
      text = t(`change.${topic}`, { purpose: purposeTitle(), processor: doc.processor(processorId)?.name ?? processorId });
      break;
    }
    case 'processor_added':
      text = t('change.processor_added', { processor: processorName() });
      break;
    case 'processor_removed':
      text = t('change.processor_removed', { processor: processorName() });
      break;
    case 'processor_changed':
      text = t('change.processor_changed', { processor: processorName() });
      break;
    case 'processor_transfer_changed':
      text = t('change.processor_transfer_changed', { processor: processorName() });
      break;
    case 'artefact_added':
      text = t('change.artefact_added', { artefact: artefact() });
      break;
    case 'artefact_removed':
      text = t('change.artefact_removed', { artefact: artefact() });
      break;
    case 'artefact_changed':
      text = t('change.artefact_changed', { artefact: artefact() });
      break;
    default:
      text = t(`change.${topic}`);
  }

  if (!NO_SUFFIX.has(topic) && change.affectedPurposes.length > 0) {
    const titles = change.affectedPurposes.map((purpose) => doc.purposeTitle(purpose.id));
    text += ` ${t('change.affects', { purposes: titles.join(', ') })}`;
  }
  return text;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Writes the entry for each locale, recording phrases and gaps in the shared collector. */
export function writeChangelogEntries(
  shared: Shared,
  locales: readonly { locale: string; phraseLocale: Doc['phraseLocale'] }[],
  source: ChangelogSource,
): { files: Record<string, string>; entries: Record<string, ChangelogEntry> } {
  const files: Record<string, string> = {};
  const entries: Record<string, ChangelogEntry> = {};
  const { diff } = source;
  for (const { locale, phraseLocale } of locales) {
    const doc = createDoc(shared, 'changelog-entry', locale, phraseLocale);
    const { t } = doc;
    const changes = diff.changes.filter((change) => !(PER_LOCALE_TEXT.test(change.kind) && change.path.split('.').pop() !== locale));
    const material = unique(changes.filter((change) => isMaterial(change.classification)).map((change) => sentence(doc, change)));
    const other = unique(changes.filter((change) => !isMaterial(change.classification)).map((change) => sentence(doc, change))).filter(
      (text) => !material.includes(text),
    );
    const summary = diff.reconsentRequired ? t('changelog.reconsent') : t('changelog.no_reconsent');

    const body = [`# ${t('changelog.title')}`, ''];
    if (material.length + other.length === 0) {
      body.push(t('changelog.none'), '');
    } else {
      body.push(summary, '');
      if (material.length > 0) body.push(`## ${t('changelog.material.heading')}`, '', ...material.map((text) => `- ${text}`), '');
      if (other.length > 0) body.push(`## ${t('changelog.other.heading')}`, '', ...other.map((text) => `- ${text}`), '');
    }
    const footer = source.previousPolicyHash === undefined ? [] : [t('changelog.previous_version', { hash: mdCode(source.previousPolicyHash) })];
    const markdown = doc.markdown(body, footer);
    const entry: ChangelogEntry = {
      _meta: doc.meta(),
      previousPolicyHash: source.previousPolicyHash ?? null,
      reconsentRequired: diff.reconsentRequired,
      summary,
      material,
      other,
    };
    entries[locale] = entry;
    const outputs = { [`changelog-entry.${locale}.md`]: markdown, [`changelog-entry.${locale}.json`]: jsonFile(entry) };
    Object.assign(files, outputs);
    shared.collector.uses(Object.keys(outputs), doc.phraser.used());
  }
  return { files, entries };
}

/**
 * The "What changed" entry for one release, per locale, from a classified registry diff.
 * Material and non-material follow the diff's classifications; whether visitors are asked again
 * is the diff's `reconsentRequired`. Edits to a text in another language are left out of a locale's entry.
 */
export function changelogEntry(registry: Registry, options: ChangelogOptions): GeneratedChangelog {
  const collector = createCollector();
  const { written, skipped } = resolveLocales(registry, options.locales, collector, ['changelog-entry']);
  const { files, entries } = writeChangelogEntries({ registry, inputs: options, collector }, written, options);
  return {
    files: sortKeys(files),
    entries,
    report: collector.report(
      { policyHash: options.policyHash, locales: written.map((entry) => entry.locale), skippedLocales: skipped, rejectedOverrides: checkOverrides(options.phraseOverrides) },
      options.requireReviewed === true,
    ),
  };
}
