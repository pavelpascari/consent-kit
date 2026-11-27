import { createHash } from 'node:crypto';
import { PHRASES, type PhraseDefinition } from './library.ts';
import { PHRASE_REVIEWS } from './reviews.ts';

/** The locales the phrase library is written in. */
export const PHRASE_LOCALES = ['en', 'de'] as const;
export type PhraseLocale = (typeof PHRASE_LOCALES)[number];

export type PhraseId = keyof typeof PHRASES;

/** Every phrase id, in the order of the library file (grouped by document). */
export const PHRASE_IDS = Object.keys(PHRASES) as PhraseId[];

type Placeholders<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholders<Rest> : never;

/** The placeholder names of a phrase, read off its English text. */
export type PhrasePlaceholder<I extends PhraseId> = Placeholders<(typeof PHRASES)[I]['en']>;

/** The parameters a phrase needs: one value per placeholder. */
export type PhraseParams<I extends PhraseId> = { [K in PhrasePlaceholder<I>]: string | number };

type PhraseArgs<I extends PhraseId> = [PhrasePlaceholder<I>] extends [never] ? [] : [params: PhraseParams<I>];

/** `draft`: written by consent-kit, not reviewed by a lawyer. `reviewed`: a review of exactly this text is on record. */
export type PhraseStatus = 'draft' | 'reviewed';

export interface PhraseReview {
  id: PhraseId;
  locale: PhraseLocale;
  reviewer: string;
  /** Day of the review, `YYYY-MM-DD`. */
  date: string;
  /** `phraseContentHash` of the text that was reviewed. A later edit no longer matches it. */
  contentHash: string;
}

/** A project's own wording for a phrase, optionally with the project's own legal review of it. */
export interface PhraseOverride {
  text: string;
  review?: { reviewer: string; date: string; contentHash: string };
}

/** Phrase id → locale (a registry locale such as "de-AT", or its base language) → replacement. */
export type PhraseOverrides = Readonly<Record<string, Readonly<Record<string, string | PhraseOverride>>>>;

export interface RejectedPhraseOverride {
  id: string;
  locale: string;
  reason: string;
}

/** One phrase a document used, in the form it was printed. */
export interface PhraseUse {
  id: PhraseId;
  locale: PhraseLocale;
  source: 'library' | 'override';
  status: PhraseStatus;
  /** The template that was used (the override's text for an override). */
  text: string;
  /** For an override: the library text it replaced. */
  libraryText?: string;
}

export interface Phraser {
  readonly locale: PhraseLocale;
  /** The text of a phrase in this locale with its placeholders filled in. */
  t<I extends PhraseId>(id: I, ...args: PhraseArgs<I>): string;
  /** Every phrase used so far, sorted by id. */
  used(): PhraseUse[];
}

export interface PhraserOptions {
  overrides?: PhraseOverrides;
  /** Default: the reviews shipped with this package. */
  reviews?: readonly PhraseReview[];
  /** The registry locale being written (e.g. "de-AT"); its overrides win over the base language's. */
  registryLocale?: string;
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPhraseId(id: string): id is PhraseId {
  return Object.hasOwn(PHRASES, id);
}

/** The phrase locale that serves a registry locale: "de-AT" → "de". Undefined when the library has no such language. */
export function phraseLocaleFor(locale: string): PhraseLocale | undefined {
  const base = locale.toLowerCase().split(/[-_]/)[0];
  return (PHRASE_LOCALES as readonly string[]).includes(base as string) ? (base as PhraseLocale) : undefined;
}

/** Placeholder names in a text, sorted and unique. */
export function placeholdersOf(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1] as string))].sort(compareStrings);
}

/** Lowercase hex SHA-256 of a phrase text (NFC-normalised). What a review is pinned to. */
export function phraseContentHash(text: string): string {
  return createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex');
}

/** One hash over every id and text in the library: changes whenever any phrase changes. */
export function phraseLibraryHash(): string {
  const hash = createHash('sha256');
  for (const id of [...PHRASE_IDS].sort(compareStrings)) {
    hash.update(id).update('\0');
    for (const locale of PHRASE_LOCALES) hash.update(PHRASES[id][locale].normalize('NFC'), 'utf8').update('\0');
  }
  return hash.digest('hex');
}

/**
 * Problems in a phrase library, as sentences; empty when it is complete. Checked for the shipped
 * library by a test: every phrase has every locale and a note, and all locales use the same placeholders.
 */
export function checkPhraseLibrary(library: Readonly<Record<string, PhraseDefinition>> = PHRASES): string[] {
  const problems: string[] = [];
  for (const id of Object.keys(library).sort(compareStrings)) {
    const phrase = library[id] as PhraseDefinition;
    const expected = placeholdersOf(phrase.en ?? '');
    for (const locale of PHRASE_LOCALES) {
      const text = phrase[locale];
      if (typeof text !== 'string' || text.trim() === '') {
        problems.push(`${id}: ${locale} text is empty`);
        continue;
      }
      const actual = placeholdersOf(text);
      if (actual.join(',') !== expected.join(',')) {
        problems.push(`${id}: ${locale} uses placeholders [${actual.join(', ')}] but en uses [${expected.join(', ')}]`);
      }
    }
    if (typeof phrase.note !== 'string' || phrase.note.trim() === '') problems.push(`${id}: note is empty`);
  }
  return problems;
}

/** The review state of a library phrase. A review whose hash no longer matches is reported as `staleReview`. */
export function phraseStatus(
  id: PhraseId,
  locale: PhraseLocale,
  reviews: readonly PhraseReview[] = PHRASE_REVIEWS,
): { status: PhraseStatus; review?: PhraseReview; staleReview?: PhraseReview } {
  const review = reviews.find((candidate) => candidate.id === id && candidate.locale === locale);
  if (!review) return { status: 'draft' };
  return review.contentHash === phraseContentHash(PHRASES[id][locale]) ? { status: 'reviewed', review } : { status: 'draft', staleReview: review };
}

export interface RecordReviewInput {
  id: PhraseId;
  locale: PhraseLocale;
  reviewer: string;
  /** `YYYY-MM-DD`. Passed in; this package never reads the clock. */
  date: string;
  /**
   * The content hash the reviewer saw (it is printed in `exportPhrases`). When given, the review
   * is refused if the text has changed since.
   */
  expectedHash?: string;
}

/**
 * Records that a lawyer reviewed the current text of a phrase. Returns a new, sorted list with one
 * review per phrase and locale; write it back with `renderReviewsModule`.
 */
export function recordReview(reviews: readonly PhraseReview[], input: RecordReviewInput): PhraseReview[] {
  if (!isPhraseId(input.id)) throw new Error(`consent-kit: unknown phrase "${String(input.id)}"`);
  if (!(PHRASE_LOCALES as readonly string[]).includes(input.locale)) throw new Error(`consent-kit: the phrase library has no locale "${String(input.locale)}"`);
  if (input.reviewer.trim() === '') throw new Error('consent-kit: a review needs a reviewer');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error(`consent-kit: review date must be YYYY-MM-DD; got "${input.date}"`);
  const contentHash = phraseContentHash(PHRASES[input.id][input.locale]);
  if (input.expectedHash !== undefined && input.expectedHash !== contentHash && !contentHash.startsWith(input.expectedHash)) {
    throw new Error(`consent-kit: the ${input.locale} text of "${input.id}" has changed since it was sent for review; export it again`);
  }
  const review: PhraseReview = { id: input.id, locale: input.locale, reviewer: input.reviewer.trim(), date: input.date, contentHash };
  return [...reviews.filter((existing) => !(existing.id === input.id && existing.locale === input.locale)), review].sort(
    (a, b) => compareStrings(a.id, b.id) || compareStrings(a.locale, b.locale),
  );
}

/** The source of `phrases/reviews.ts` for a list of reviews. */
export function renderReviewsModule(reviews: readonly PhraseReview[]): string {
  const quote = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const rows = reviews.map(
    (review) =>
      `  { id: ${quote(review.id)}, locale: ${quote(review.locale)}, reviewer: ${quote(review.reviewer)}, date: ${quote(review.date)}, contentHash: ${quote(review.contentHash)} },\n`,
  );
  const list = rows.length === 0 ? '[]' : `[\n${rows.join('')}]`;
  return `// Legal reviews of consent-kit's phrase library. Regenerate with \`renderReviewsModule\`
// after \`recordReview\`; do not edit by hand. A review counts only while its
// \`contentHash\` matches the current text of the phrase.
import type { PhraseReview } from './phrases.ts';

export const PHRASE_REVIEWS: readonly PhraseReview[] = ${list};
`;
}

function cell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
}

/**
 * The whole library as one Markdown document: what is sent to the lawyer. One row per phrase with
 * its id, the English and German text, the review status per locale and where the phrase appears.
 * The short hash after a draft is what `recordReview` takes as `expectedHash`.
 */
export function exportPhrases(options: { reviews?: readonly PhraseReview[] } = {}): string {
  const reviews = options.reviews ?? PHRASE_REVIEWS;
  let unreviewed = 0;
  const rows = PHRASE_IDS.map((id) => {
    const status = PHRASE_LOCALES.map((locale) => {
      const state = phraseStatus(id, locale, reviews);
      const label = locale.toUpperCase();
      if (state.status === 'reviewed' && state.review) return `${label}: reviewed (${state.review.reviewer}, ${state.review.date})`;
      unreviewed += 1;
      const hash = `\`${phraseContentHash(PHRASES[id][locale]).slice(0, 12)}\``;
      return state.staleReview
        ? `${label}: draft, text changed since the review by ${state.staleReview.reviewer} on ${state.staleReview.date} ${hash}`
        : `${label}: draft ${hash}`;
    }).join('<br>');
    return `| \`${id}\` | ${cell(PHRASES[id].en)} | ${cell(PHRASES[id].de)} | ${status} | ${cell(PHRASES[id].note)} |`;
  });
  const total = PHRASE_IDS.length * PHRASE_LOCALES.length;
  return [
    '# consent-kit phrase library: texts for legal review',
    '',
    'Every sentence the consent-kit document generator can write, in English and German. These texts are drafts written by non-lawyers; they are not legal advice. Words in `{braces}` are placeholders filled in from the project\'s registry.',
    '',
    `Library hash: \`${phraseLibraryHash()}\``,
    '',
    `${unreviewed} of ${total} texts are unreviewed.`,
    '',
    'To approve a text, return its id, the language and the short hash shown next to "draft". A text that is edited after its review becomes a draft again.',
    '',
    '| Id | EN | DE | Status | Where it appears |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}

function overrideFor(id: string, locale: PhraseLocale, options: PhraserOptions): { key: string; override: PhraseOverride } | undefined {
  const perLocale = options.overrides?.[id];
  if (!perLocale) return undefined;
  for (const key of [options.registryLocale, locale]) {
    if (key === undefined || !Object.hasOwn(perLocale, key)) continue;
    const value = perLocale[key] as string | PhraseOverride;
    return { key, override: typeof value === 'string' ? { text: value } : value };
  }
  return undefined;
}

function overrideProblem(id: string, override: PhraseOverride): string | undefined {
  if (!isPhraseId(id)) return 'there is no phrase with this id';
  if (typeof override.text !== 'string' || override.text.trim() === '') return 'the text is empty';
  const allowed = placeholdersOf(PHRASES[id].en);
  const unknown = placeholdersOf(override.text).filter((name) => !allowed.includes(name));
  if (unknown.length > 0) {
    return `uses the placeholder {${unknown.join('}, {')}}, which the phrase does not have (it has: ${allowed.join(', ') || 'none'})`;
  }
  return undefined;
}

/** Overrides that cannot be applied, sorted by id and locale. They are never used; the library text is. */
export function checkOverrides(overrides: PhraseOverrides | undefined): RejectedPhraseOverride[] {
  const rejected: RejectedPhraseOverride[] = [];
  for (const id of Object.keys(overrides ?? {}).sort(compareStrings)) {
    const perLocale = (overrides as PhraseOverrides)[id] ?? {};
    for (const locale of Object.keys(perLocale).sort(compareStrings)) {
      const value = perLocale[locale] as string | PhraseOverride;
      const reason = overrideProblem(id, typeof value === 'string' ? { text: value } : value);
      if (reason !== undefined) rejected.push({ id, locale, reason });
    }
  }
  return rejected;
}

/** A phrase source for one locale that remembers every phrase it handed out. */
export function createPhraser(locale: PhraseLocale, options: PhraserOptions = {}): Phraser {
  const reviews = options.reviews ?? PHRASE_REVIEWS;
  const uses = new Map<PhraseId, PhraseUse>();

  function resolve(id: PhraseId): PhraseUse {
    const libraryText = PHRASES[id][locale];
    const found = overrideFor(id, locale, options);
    if (found && overrideProblem(id, found.override) === undefined) {
      const { text, review } = found.override;
      const reviewed = review !== undefined && review.contentHash === phraseContentHash(text);
      return { id, locale, source: 'override', status: reviewed ? 'reviewed' : 'draft', text, libraryText };
    }
    return { id, locale, source: 'library', status: phraseStatus(id, locale, reviews).status, text: libraryText };
  }

  return {
    locale,
    t(id, ...args) {
      if (!isPhraseId(id)) throw new Error(`consent-kit: unknown phrase "${String(id)}"`);
      let use = uses.get(id);
      if (!use) {
        use = resolve(id);
        uses.set(id, use);
      }
      const params = (args[0] ?? {}) as Record<string, string | number>;
      return use.text.replace(PLACEHOLDER, (_, name: string) => {
        if (!Object.hasOwn(params, name)) throw new Error(`consent-kit: phrase "${id}" is missing placeholder "${name}"`);
        return String(params[name]);
      });
    },
    used() {
      return [...uses.values()].sort((a, b) => compareStrings(a.id, b.id));
    },
  };
}
