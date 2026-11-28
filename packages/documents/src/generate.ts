import type { Registry } from '@consent-kit/schema';
import {
  createCollector,
  createDoc,
  resolveLocales,
  type CommonOptions,
  type DocumentId,
  type GeneratedDocuments,
  type Shared,
  type Slots,
} from './context.ts';
import { writeChangelogEntries, type ChangelogSource } from './changelog.ts';
import { cookieTable } from './cookies.ts';
import { compareStrings, sortKeys } from './internal.ts';
import { imprint } from './imprint.ts';
import { fieldNotices } from './notices.ts';
import { checkOverrides } from './phrases/phrases.ts';
import { privacyPolicy } from './policy.ts';
import { processorList } from './processors.ts';
import { recordOfProcessing } from './ropa.ts';

export interface DocumentOptions extends CommonOptions {
  /** Hand-written, free-form texts around the generated sections: `intro` and `outro`. */
  slots?: Slots;
  /** Registry locale → URL of the published cookie table, for the link in the privacy policy. Default: the generated file's name. */
  cookieTableLinks?: Readonly<Record<string, string>>;
  /** Registry locale → URL of the published request form (`subjectRequests`), for the link in the privacy policy. Default: the endpoint. */
  subjectRequestFormLinks?: Readonly<Record<string, string>>;
  /** Also write the "What changed" entry for this diff (`changelog-entry.<locale>.md` and `.json`). */
  changelog?: ChangelogSource;
}

export const FIXED_SLOTS = ['intro', 'outro'] as const;

/** Every slot id there is. The registry no longer adds any: what used to be a slot is a registry field. */
export function slotIds(_registry?: Registry): string[] {
  return [...FIXED_SLOTS];
}

/** Slots of earlier versions, and the registry field each one became. */
const MOVED_SLOTS: Readonly<Record<string, string>> = {
  dpo: 'controller.dpo',
  representative: 'controller.euRepresentative',
  supervisory_authority: 'controller.supervisoryAuthority',
  automated_decision_making: 'purposes[].automatedDecisionMaking',
  provision_requirement: 'collectionPoints[].fields[].provision and .consequence',
  security_measures: 'securityMeasures',
  legitimate_interest: 'purposes[].legitimateInterest',
  data_subjects: 'purposes[].dataSubjects',
};

const DOCUMENTS: readonly DocumentId[] = ['privacy-policy', 'cookies', 'ropa', 'processors', 'field-notices'];

/**
 * Writes every registry-derived document in every locale: privacy policy, cookie and storage
 * table, record of processing activities, processor list and field notices, and the imprint
 * when the registry declares `imprint`.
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
    if (known.includes(slot)) continue;
    const moved = MOVED_SLOTS[slot.split('.')[0] as string];
    collector.error({
      code: 'unknown_slot',
      message:
        moved === undefined
          ? `slot "${slot}" does not exist and was not used (slots: ${known.join(', ')})`
          : `slot "${slot}" no longer exists and was not used: this information now belongs in the registry, as ${moved}`,
    });
  }

  const documents: DocumentId[] = [...DOCUMENTS];
  if (registry.imprint !== undefined) documents.push('imprint');
  if (options.changelog) documents.push('changelog-entry');
  const { written, skipped } = resolveLocales(registry, options.locales, collector, documents);
  for (const { locale, phraseLocale } of written) {
    const doc = (id: DocumentId) => createDoc(shared, id, locale, phraseLocale);
    const emit = (document: ReturnType<typeof doc>, outputs: Record<string, string>) => {
      Object.assign(files, outputs);
      collector.uses(Object.keys(outputs), document.phraser.used());
    };

    const cookiesFile = `cookies.${locale}.md`;
    const policy = doc('privacy-policy');
    emit(policy, { [`privacy-policy.${locale}.md`]: privacyPolicy(policy, { cookieTable: options.cookieTableLinks?.[locale] ?? cookiesFile, subjectRequestForm: options.subjectRequestFormLinks?.[locale] }) });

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

    if (registry.imprint !== undefined) {
      const provider = doc('imprint');
      emit(provider, { [`imprint.${locale}.md`]: imprint(provider, registry.imprint) });
    }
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
