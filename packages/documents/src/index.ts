/**
 * @consent-kit/documents: the documents a visitor or a regulator may ask for, written from the
 * registry with consent-kit's phrase library. Tooling, not legal advice: every phrase is a draft
 * until a lawyer's review of exactly that text is on record.
 */
export { generateDocuments, slotIds, FIXED_SLOTS, type DocumentOptions } from './generate.ts';
export { changelogEntry, CHANGE_TOPICS, type ChangelogEntry, type ChangelogOptions, type ChangelogSource, type GeneratedChangelog } from './changelog.ts';
export type {
  CommonOptions,
  DocumentId,
  DocumentsReport,
  Gap,
  GapSeverity,
  GeneratedDocuments,
  Meta,
  OverrideInEffect,
  ReportError,
  ReportedPhrase,
  SlotValue,
  Slots,
} from './context.ts';
export type { FieldNotice, FieldNotices } from './notices.ts';
export {
  CONFIRMATION_DAYS,
  HONEYPOT_FIELD,
  MAX_DETAILS_LENGTH,
  MAX_EMAIL_FIELD_LENGTH,
  fulfilmentChecklist,
  subjectRequestOutputs,
  type PageOptions,
  type SubjectRequestLocale,
  type SubjectRequestManifest,
  type SubjectRequestOutputOptions,
  type SubjectRequestOutputs,
  type SubjectRequestPages,
  type SubjectRequestTexts,
} from './subject-requests.ts';
export { PHRASES, type PhraseDefinition } from './phrases/library.ts';
export { PHRASE_REVIEWS } from './phrases/reviews.ts';
export {
  PHRASE_IDS,
  PHRASE_LOCALES,
  checkOverrides,
  checkPhraseLibrary,
  createPhraser,
  exportPhrases,
  phraseContentHash,
  phraseLibraryHash,
  phraseLocaleFor,
  phraseStatus,
  placeholdersOf,
  recordReview,
  renderReviewsModule,
  type PhraseId,
  type PhraseLocale,
  type PhraseOverride,
  type PhraseOverrides,
  type PhraseParams,
  type PhraseReview,
  type PhraseStatus,
  type PhraseUse,
  type Phraser,
  type PhraserOptions,
  type RecordReviewInput,
  type RejectedPhraseOverride,
} from './phrases/phrases.ts';
