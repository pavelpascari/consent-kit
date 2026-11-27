import type { Registry } from '@consent-kit/schema';
import {
  createCollector,
  createDoc,
  resolveLocales,
  type CommonOptions,
  type DocumentId,
  type GeneratedDocuments,
  type Labels,
  type Shared,
  type Slots,
} from './context.ts';
import { writeChangelogEntries, type ChangelogSource } from './changelog.ts';
import { cookieTable } from './cookies.ts';
import { compareStrings, sortKeys } from './internal.ts';
import { fieldNotices } from './notices.ts';
import { checkOverrides } from './phrases/phrases.ts';
import { privacyPolicy } from './policy.ts';
import { processorList } from './processors.ts';
import { recordOfProcessing } from './ropa.ts';

export interface DocumentOptions extends CommonOptions {
  /** Hand-written texts. A required slot that is not supplied becomes a visible TODO and a gap in the report. */
  slots?: Slots;
  /** Names for data categories and retention events, which the registry holds only as identifiers. */
  labels?: Labels;
  /** Registry locale → URL of the published cookie table, for the link in the privacy policy. Default: the generated file's name. */
  cookieTableLinks?: Readonly<Record<string, string>>;
  /** Also write the "What changed" entry for this diff (`changelog-entry.<locale>.md` and `.json`). */
  changelog?: ChangelogSource;
}

export const FIXED_SLOTS = [
  'intro',
  'outro',
  'dpo',
  'representative',
  'supervisory_authority',
  'automated_decision_making',
  'provision_requirement',
  'security_measures',
] as const;

/** Every slot id that means something for this registry. */
export function slotIds(registry: Registry): string[] {
  return [
    ...FIXED_SLOTS,
    ...registry.purposes.filter((purpose) => purpose.basis === 'legitimate_interest').map((purpose) => `legitimate_interest.${purpose.id}`),
    ...registry.purposes.map((purpose) => `data_subjects.${purpose.id}`),
  ].sort(compareStrings);
}

const DOCUMENTS: readonly DocumentId[] = ['privacy-policy', 'cookies', 'ropa', 'processors', 'field-notices'];

/**
 * Writes every registry-derived document in every locale: privacy policy, cookie and storage
 * table, record of processing activities, processor list and field notices.
 *
 * Pure: the same registry and options always give the same files. Nothing here is legal advice;
 * the report says which texts no lawyer has reviewed and which information is missing.
 */
export function generateDocuments(registry: Registry, options: DocumentOptions): GeneratedDocuments {
  const collector = createCollector();
  const shared: Shared = { registry, inputs: options, collector };
  const files: Record<string, string> = {};

  const known = slotIds(registry);
  for (const slot of Object.keys(options.slots ?? {}).sort(compareStrings)) {
    if (!known.includes(slot)) {
      collector.error({ code: 'unknown_slot', message: `slot "${slot}" does not exist for this registry and was not used (slots: ${known.join(', ')})` });
    }
    if (options.slots?.[slot] === false && /^(legitimate_interest|data_subjects)\./.test(slot)) {
      collector.error({ code: 'slot_not_optional', message: `slot "${slot}" cannot be set to false: this information is always required` });
    }
  }

  const { written, skipped } = resolveLocales(registry, options.locales, collector, options.changelog ? [...DOCUMENTS, 'changelog-entry'] : DOCUMENTS);
  for (const { locale, phraseLocale } of written) {
    const doc = (id: DocumentId) => createDoc(shared, id, locale, phraseLocale);
    const emit = (document: ReturnType<typeof doc>, outputs: Record<string, string>) => {
      Object.assign(files, outputs);
      collector.uses(Object.keys(outputs), document.phraser.used());
    };

    const cookiesFile = `cookies.${locale}.md`;
    const policy = doc('privacy-policy');
    emit(policy, { [`privacy-policy.${locale}.md`]: privacyPolicy(policy, { cookieTable: options.cookieTableLinks?.[locale] ?? cookiesFile }) });

    const cookies = doc('cookies');
    const table = cookieTable(cookies);
    emit(cookies, { [cookiesFile]: table.markdown, [`cookies.${locale}.json`]: table.json });

    const ropa = doc('ropa');
    const record = recordOfProcessing(ropa);
    emit(ropa, { [`ropa.${locale}.md`]: record.markdown, [`ropa.${locale}.csv`]: record.csv });

    const processors = doc('processors');
    const list = processorList(processors);
    emit(processors, { [`processors.${locale}.md`]: list.markdown, [`processors.${locale}.json`]: list.json });

    const notices = doc('field-notices');
    emit(notices, { [`field-notices.${locale}.json`]: fieldNotices(notices) });
  }
  if (options.changelog) Object.assign(files, writeChangelogEntries(shared, written, options.changelog).files);

  return {
    files: sortKeys(files),
    report: collector.report(
      { policyHash: options.policyHash, locales: written.map((entry) => entry.locale), skippedLocales: skipped, rejectedOverrides: checkOverrides(options.phraseOverrides) },
      options.requireReviewed === true,
    ),
  };
}
