import { EEA_COUNTRIES, parseDuration } from '@consent-kit/schema';
import type { LawfulBasis, LocalizedText, Processor, Purpose, Registry } from '@consent-kit/schema';
import { countryName } from './countries.ts';
import { withBuiltInPurposes } from './subject-requests.ts';
import { compareStrings, inputHash, mdCode, sortById, sortedUnique } from './internal.ts';
import {
  createPhraser,
  phraseLibraryHash,
  phraseLocaleFor,
  type PhraseLocale,
  type PhraseOverrides,
  type PhraseReview,
  type PhraseUse,
  type Phraser,
  type RejectedPhraseOverride,
} from './phrases/phrases.ts';

export type DocumentId = 'privacy-policy' | 'cookies' | 'ropa' | 'processors' | 'field-notices' | 'imprint' | 'changelog-entry' | 'subject-requests';

/** A hand-written text per registry locale, or `false`: leave it out. */
export type SlotValue = LocalizedText | false;

/**
 * Hand-written, free-form texts, by slot id: `intro` (before the first section of the privacy
 * policy) and `outro` (after the last). Both are optional. Everything else a document states
 * comes from the registry.
 */
export type Slots = Readonly<Record<string, SlotValue>>;

/** Options shared by `generateDocuments` and `changelogEntry`. */
export interface CommonOptions {
  /** `policySnapshot(registry).hash` from `@consent-kit/compiler`. Stamped on every document. */
  policyHash: string;
  /** The consent revision the documents belong to. */
  revision?: number;
  /** Printed verbatim as the document date. This package never reads the clock. */
  generatedAt?: string;
  /** Which registry locales to write. Default: all of `registry.locales`. */
  locales?: readonly string[];
  /** Project wording for library phrases. Every override in effect is listed in the report. */
  phraseOverrides?: PhraseOverrides;
  /** Reviews of the library. Default: the reviews shipped with this package. */
  reviews?: readonly PhraseReview[];
  /** Fail (`report.ok === false`) when any phrase used is unreviewed. */
  requireReviewed?: boolean;
}

export type GapSeverity = 'required' | 'advisory';

/** Something a document needed that the registry does not state. */
export interface Gap {
  code:
    /** A statement the validator requires is absent: only possible for a registry that was not validated. */
    | 'registry_statement_missing'
    | 'locale_unsupported'
    | 'controller_address_missing'
    | 'data_category_label_missing'
    | 'data_subject_label_missing'
    | 'retention_event_label_missing'
    | 'purpose_recipients_unknown'
    | 'processor_dpa_missing'
    | 'security_measures_missing'
    | 'storage_lifetime_undeclared'
    /** `imprint` names no second way of getting in touch besides the email address. */
    | 'imprint_second_contact_missing';
  /** `required`: the document is incomplete without it. `advisory`: it reads worse or may be incomplete. */
  severity: GapSeverity;
  /** The registry field that would close the gap, as a path: `controller.address`, `dataCategories.email`, `purposes.contact.processors`. */
  subject: string;
  message: string;
  documents: DocumentId[];
  locales: string[];
}

export interface ReportedPhrase {
  id: string;
  locale: PhraseLocale;
  source: 'library' | 'override';
  /** File names that use it. */
  files: string[];
}

export interface OverrideInEffect {
  id: string;
  locale: PhraseLocale;
  /** `reviewed` only when the override carries the project's own review of exactly this text. */
  status: 'draft' | 'reviewed';
  text: string;
  libraryText: string;
  files: string[];
}

export interface ReportError {
  code: 'unreviewed_phrases' | 'override_rejected' | 'unknown_slot' | 'unknown_locale';
  message: string;
}

export interface DocumentsReport {
  /** False when `errors` is not empty. */
  ok: boolean;
  errors: ReportError[];
  policyHash: string;
  phraseLibraryHash: string;
  /** Registry locales that were written. */
  locales: string[];
  /** Registry locales the phrase library has no language for. Nothing is written for them. */
  skippedLocales: string[];
  /** Phrases used that no lawyer has reviewed (including unreviewed overrides). */
  unreviewedPhrases: ReportedPhrase[];
  /** Project overrides that were applied. Always listed, reviewed or not. */
  overrides: OverrideInEffect[];
  /** Overrides that could not be applied; the library text was used instead. */
  rejectedOverrides: RejectedPhraseOverride[];
  gaps: Gap[];
  slots: { filled: string[]; notApplicable: string[] };
}

export interface GeneratedDocuments {
  /** File name → contents, sorted by name. */
  files: Record<string, string>;
  report: DocumentsReport;
}

/** Collects, across documents and locales, what ends up in the report. */
export interface Collector {
  gap(gap: Omit<Gap, 'documents' | 'locales'>, document: DocumentId, locale: string): void;
  uses(files: readonly string[], uses: readonly PhraseUse[]): void;
  slot(id: string, state: 'filled' | 'notApplicable'): void;
  error(error: ReportError): void;
  report(base: Pick<DocumentsReport, 'policyHash' | 'locales' | 'skippedLocales' | 'rejectedOverrides'>, requireReviewed: boolean): DocumentsReport;
}

export function createCollector(): Collector {
  const gaps = new Map<string, Gap>();
  const phrases = new Map<string, { use: PhraseUse; files: Set<string> }>();
  const slots = new Map<string, Set<'filled' | 'notApplicable'>>();
  const errors: ReportError[] = [];

  return {
    gap(gap, document, locale) {
      const key = `${gap.code}\0${gap.subject}`;
      const existing = gaps.get(key) ?? { ...gap, documents: [], locales: [] };
      if (!existing.documents.includes(document)) existing.documents.push(document);
      if (!existing.locales.includes(locale)) existing.locales.push(locale);
      gaps.set(key, existing);
    },
    uses(files, uses) {
      for (const use of uses) {
        const key = `${use.id}\0${use.locale}\0${use.text}`;
        const entry = phrases.get(key) ?? { use, files: new Set<string>() };
        for (const file of files) entry.files.add(file);
        phrases.set(key, entry);
      }
    },
    slot(id, state) {
      slots.set(id, (slots.get(id) ?? new Set()).add(state));
    },
    error(error) {
      errors.push(error);
    },
    report(base, requireReviewed) {
      const used = [...phrases.values()].sort((a, b) => compareStrings(a.use.id, b.use.id) || compareStrings(a.use.locale, b.use.locale));
      const unreviewedPhrases = used
        .filter(({ use }) => use.status === 'draft')
        .map(({ use, files }) => ({ id: use.id, locale: use.locale, source: use.source, files: sortedUnique(files) }));
      const overrides = used
        .filter(({ use }) => use.source === 'override')
        .map(({ use, files }) => ({
          id: use.id,
          locale: use.locale,
          status: use.status,
          text: use.text,
          libraryText: use.libraryText ?? '',
          files: sortedUnique(files),
        }));
      const allErrors = [...errors];
      for (const rejected of base.rejectedOverrides) {
        allErrors.push({ code: 'override_rejected', message: `phrase override ${rejected.id} (${rejected.locale}) was not applied: ${rejected.reason}` });
      }
      if (requireReviewed && unreviewedPhrases.length > 0) {
        allErrors.push({
          code: 'unreviewed_phrases',
          message: `${unreviewedPhrases.length} phrase text(s) in use have not been legally reviewed`,
        });
      }
      const slotsWith = (state: 'filled' | 'notApplicable') =>
        [...slots].filter(([, states]) => states.has(state)).map(([id]) => id).sort(compareStrings);
      return {
        ok: allErrors.length === 0,
        errors: allErrors,
        policyHash: base.policyHash,
        phraseLibraryHash: phraseLibraryHash(),
        locales: base.locales,
        skippedLocales: base.skippedLocales,
        unreviewedPhrases,
        overrides,
        rejectedOverrides: base.rejectedOverrides,
        gaps: [...gaps.values()]
          .map((gap) => ({ ...gap, documents: [...gap.documents].sort(compareStrings), locales: [...gap.locales].sort(compareStrings) }))
          .sort((a, b) => compareStrings(a.severity, b.severity) * -1 || compareStrings(a.code, b.code) || compareStrings(a.subject, b.subject)),
        slots: { filled: slotsWith('filled'), notApplicable: slotsWith('notApplicable') },
      };
    },
  };
}

export interface DocInputs extends CommonOptions {
  slots?: Slots;
}

export const BASIS_ORDER: readonly LawfulBasis[] = ['consent', 'contract', 'legal_obligation', 'legitimate_interest', 'vital_interests', 'public_task'];

export interface Meta {
  generator: '@consent-kit/documents';
  document: DocumentId;
  locale: string;
  policyHash: string;
  revision: number | null;
  generatedAt: string | null;
  phraseLibrary: string;
  phraseOverrides: string | null;
  slots: string | null;
  /** Ids of the phrases in this document that have not been legally reviewed. */
  unreviewedPhrases: string[];
  /** The visible "unreviewed draft" stamp, or null when every phrase used is reviewed. */
  notice: string | null;
}

/** Everything one document in one locale is written with. */
export interface Doc {
  readonly id: DocumentId;
  /** The registry locale being written. */
  readonly locale: string;
  readonly phraseLocale: PhraseLocale;
  readonly registry: Registry;
  readonly phraser: Phraser;
  readonly t: Phraser['t'];
  gap(gap: Omit<Gap, 'documents' | 'locales'>): void;
  /** Registry text in this locale. */
  text(text: LocalizedText | undefined): string | undefined;
  purposes(): Purpose[];
  purpose(id: string): Purpose | undefined;
  purposeTitle(id: string): string;
  processor(id: string | undefined): Processor | undefined;
  /** Third-party processors (not `firstParty`) of a purpose: those of its artefacts and those it lists under `processors`, by id. */
  recipientsOf(purposeId: string): Processor[];
  /** False when a purpose has no recipient and does not say so with `processors: []`. Reports the gap. */
  recipientsStated(purpose: Purpose): boolean;
  purposesOf(processorId: string): Purpose[];
  processorName(processor: Processor): string;
  country(code: string): string;
  outsideEea(processor: Processor): boolean;
  /** The transfer safeguard in words; "not applicable" inside the EU/EEA. */
  safeguard(processor: Processor): string;
  /** A data category as Markdown (`plain: false`) or plain text: its name from `dataCategories`, or its registry id. */
  dataCategory(id: string, plain?: boolean): string;
  /** True when `dataCategories` flags the category as a special category (Art. 9 GDPR). */
  specialCategory(id: string): boolean;
  /** A category of data subjects: its name from `dataSubjectCategories`, or its registry id. */
  dataSubject(id: string, plain?: boolean): string;
  retention(value: string): string;
  days(count: number): string;
  /** A hand-written slot as Markdown paragraphs: its text, or nothing. */
  slotBlock(id: string): string[];
  /**
   * For a statement the validator requires and this registry lacks: reports a required gap at
   * `subject` (a registry path) and returns the visible TODO marker to print in its place.
   */
  missing(subject: string, what: string): string;
  /** Wraps the body with the reproducibility comment, the unreviewed stamp and the version footer. */
  markdown(body: readonly string[], footer?: readonly string[]): string;
  /** `_meta` for a JSON document. Call it after every phrase of the document has been used. */
  meta(): Meta;
}

export interface Shared {
  registry: Registry;
  inputs: DocInputs;
  collector: Collector;
}

export function createDoc(shared: Shared, id: DocumentId, locale: string, phraseLocale: PhraseLocale): Doc {
  const { inputs, collector } = shared;
  const phraser = createPhraser(phraseLocale, { overrides: inputs.phraseOverrides, reviews: inputs.reviews, registryLocale: locale });
  const t = phraser.t;
  // The built-in purpose of `subjectRequests`, with its texts in this locale: listed like any other.
  const registry = withBuiltInPurposes(shared.registry, locale, t);
  const purposes = sortById(registry.purposes);
  const purposeById = new Map(purposes.map((purpose) => [purpose.id, purpose]));
  const processorById = new Map(registry.processors.map((processor) => [processor.id, processor]));
  const gap: Doc['gap'] = (entry) => collector.gap(entry, id, locale);
  const text: Doc['text'] = (value) => value?.[locale];

  const days = (count: number) => (count === 1 ? t('duration.day_one') : t('duration.days', { count }));
  const years = (count: number) => (count === 1 ? t('duration.year_one') : t('duration.years', { count }));

  const unreviewed = () => phraser.used().filter((use) => use.status === 'draft' && use.id !== 'common.unreviewed_stamp');
  const stamp = () => {
    const count = unreviewed().length;
    return count === 0 ? null : t('common.unreviewed_stamp', { count });
  };
  const hashes = () => ({
    phraseLibrary: phraseLibraryHash().slice(0, 12),
    phraseOverrides: inputHash(inputs.phraseOverrides),
    slots: inputHash(inputs.slots),
  });

  const doc: Doc = {
    id,
    locale,
    phraseLocale,
    registry,
    phraser,
    t,
    gap,
    text,
    purposes: () => purposes,
    purpose: (purposeId) => purposeById.get(purposeId),
    purposeTitle: (purposeId) => text(purposeById.get(purposeId)?.title) ?? purposeId,
    processor: (processorId) => (processorId === undefined ? undefined : processorById.get(processorId)),
    recipientsOf(purposeId) {
      const ids = sortedUnique([
        ...registry.artefacts.filter((artefact) => artefact.purposes.includes(purposeId) && artefact.processor !== undefined).map((artefact) => artefact.processor as string),
        ...(purposeById.get(purposeId)?.processors ?? []),
      ]);
      return ids.map((processorId) => processorById.get(processorId)).filter((processor): processor is Processor => processor !== undefined && processor.firstParty !== true);
    },
    recipientsStated(purpose) {
      if (purpose.processors !== undefined || doc.recipientsOf(purpose.id).length > 0) return true;
      gap({
        code: 'purpose_recipients_unknown',
        severity: 'advisory',
        subject: `purposes.${purpose.id}.processors`,
        message: `The purpose "${purpose.id}" has no recipient: no artefact binds a third-party processor to it and it lists none. Add "processors: []" to the purpose to state that there are none, or list the processors that receive its data (for example the email provider behind a form).`,
      });
      return false;
    },
    purposesOf(processorId) {
      const ids = sortedUnique([
        ...registry.artefacts.filter((artefact) => artefact.processor === processorId).flatMap((artefact) => artefact.purposes),
        ...purposes.filter((purpose) => (purpose.processors ?? []).includes(processorId)).map((purpose) => purpose.id),
      ]);
      return ids.map((purposeId) => purposeById.get(purposeId)).filter((purpose): purpose is Purpose => purpose !== undefined);
    },
    processorName: (processor) =>
      processor.legalEntity !== undefined && processor.legalEntity !== processor.name ? `${processor.name} (${processor.legalEntity})` : processor.name,
    country: (code) => countryName(code, phraseLocale),
    outsideEea: (processor) => !EEA_COUNTRIES.has(processor.country),
    safeguard(processor) {
      if (EEA_COUNTRIES.has(processor.country)) return t('transfer.within_eea');
      // The validator requires a mechanism outside the EU/EEA; say so rather than guess if it is absent.
      return processor.transferMechanism === undefined ? t('common.not_declared') : t(`transfer.${processor.transferMechanism}`);
    },
    dataCategory(categoryId, plain = false) {
      const label = registry.dataCategories?.[categoryId]?.title[locale];
      if (label !== undefined) return label;
      gap({
        code: 'data_category_label_missing',
        severity: 'advisory',
        subject: `dataCategories.${categoryId}`,
        message: `The data category "${categoryId}" has no name; documents print the registry identifier. Add "${categoryId}: { title: { <locale>: <name> } }" under the top-level dataCategories.`,
      });
      return plain ? categoryId : mdCode(categoryId);
    },
    specialCategory: (categoryId) => registry.dataCategories?.[categoryId]?.special === true,
    dataSubject(subjectId, plain = false) {
      const label = registry.dataSubjectCategories?.[subjectId]?.title[locale];
      if (label !== undefined) return label;
      gap({
        code: 'data_subject_label_missing',
        severity: 'advisory',
        subject: `dataSubjectCategories.${subjectId}`,
        message: `The data subject category "${subjectId}" has no name; documents print the registry identifier. Add "${subjectId}: { title: { <locale>: <name> } }" under the top-level dataSubjectCategories.`,
      });
      return plain ? subjectId : mdCode(subjectId);
    },
    retention(value) {
      const parsed = parseDuration(value);
      if (!parsed) return value;
      if (parsed.form === 'session') return t('retention.session');
      if (parsed.form === 'until-withdrawn') return t('retention.until_withdrawn');
      if (parsed.form === 'persistent') return t('duration.storage_persistent');
      if (parsed.form === 'fixed') return days(parsed.days);
      if (parsed.form === 'years') return years(parsed.years);
      const duration = parsed.form === 'after-event' ? days(parsed.days) : years(parsed.years);
      const label = registry.retentionEvents?.[parsed.event]?.[locale];
      if (label !== undefined) return t('retention.after_event', { duration, event: label });
      gap({
        code: 'retention_event_label_missing',
        severity: 'advisory',
        subject: `retentionEvents.${parsed.event}`,
        message: `The retention event "${parsed.event}" has no description; documents print the registry identifier. Add "${parsed.event}: { <locale>: <what happens> }" under the top-level retentionEvents.`,
      });
      return t('retention.after_event_unlabelled', { duration, event: parsed.event });
    },
    days,
    slotBlock(slotId) {
      const value = inputs.slots?.[slotId];
      if (value === false) {
        collector.slot(slotId, 'notApplicable');
        return [];
      }
      const filled = value?.[locale];
      if (typeof filled !== 'string' || filled.trim() === '') return [];
      collector.slot(slotId, 'filled');
      return [filled.trim(), ''];
    },
    missing(subject, what) {
      gap({
        code: 'registry_statement_missing',
        severity: 'required',
        subject,
        message: `The registry does not state ${what}. Run "consent-kit check": the validator says exactly what to add at ${subject}.`,
      });
      return `**${t('common.required_slot', { what })}** ${mdCode(subject)}`;
    },
    markdown(body, footer = []) {
      const lines = [`${t('common.version_footer', { hash: mdCode(inputs.policyHash) })}`, ...footer];
      if (inputs.revision !== undefined) lines.push(t('common.revision', { revision: inputs.revision }));
      if (inputs.generatedAt !== undefined) lines.push(t('common.generated_at', { date: inputs.generatedAt }));
      const notice = stamp();
      const h = hashes();
      const comment = [
        'Generated by @consent-kit/documents. Do not edit: change the registry, the slots or the phrase overrides and generate again.',
        `document=${id}`,
        `locale=${locale}`,
        `policy=${inputs.policyHash}`,
        `revision=${inputs.revision ?? 'none'}`,
        `generated-at=${inputs.generatedAt ?? 'none'}`,
        `phrases=${h.phraseLibrary}`,
        `overrides=${h.phraseOverrides ?? 'none'}`,
        `slots=${h.slots ?? 'none'}`,
      ].join(' ');
      const out = [`<!-- ${comment.replace(/--/g, '- -')} -->`, ''];
      if (notice !== null) out.push(`> **${notice}**`, '');
      out.push(...trimBlankLines(body), '', '---', '', lines.join('  \n'), '');
      return out.join('\n');
    },
    meta() {
      const notice = stamp();
      return {
        generator: '@consent-kit/documents',
        document: id,
        locale,
        policyHash: inputs.policyHash,
        revision: inputs.revision ?? null,
        generatedAt: inputs.generatedAt ?? null,
        ...hashes(),
        unreviewedPhrases: unreviewed().map((use) => use.id),
        notice,
      };
    },
  };
  return doc;
}

function trimBlankLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (line === '' && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(line);
  }
  while (out[out.length - 1] === '') out.pop();
  return out;
}

/** The registry locales to write, each with the phrase-library language that serves it. */
export function resolveLocales(
  registry: Registry,
  requested: readonly string[] | undefined,
  collector: Collector,
  documents: readonly DocumentId[],
): { written: { locale: string; phraseLocale: PhraseLocale }[]; skipped: string[] } {
  const written: { locale: string; phraseLocale: PhraseLocale }[] = [];
  const skipped: string[] = [];
  for (const locale of requested ?? registry.locales) {
    if (!registry.locales.includes(locale)) {
      collector.error({ code: 'unknown_locale', message: `locale "${locale}" is not declared in the registry (locales: ${registry.locales.join(', ')})` });
      continue;
    }
    const phraseLocale = phraseLocaleFor(locale);
    if (phraseLocale === undefined) {
      skipped.push(locale);
      for (const document of documents) {
        collector.gap(
          {
            code: 'locale_unsupported',
            severity: 'required',
            subject: `locales.${locale}`,
            message: `The phrase library has no texts for "${locale}" (it has English and German). No documents were written for this locale.`,
          },
          document,
          locale,
        );
      }
      continue;
    }
    written.push({ locale, phraseLocale });
  }
  return { written, skipped };
}
