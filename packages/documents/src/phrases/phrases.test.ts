import { describe, expect, it } from 'vitest';
import { PHRASES } from './library.ts';
import {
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
  type PhraseReview,
} from './phrases.ts';
import { PHRASE_REVIEWS } from './reviews.ts';

describe('library completeness', () => {
  it('has no problems: every phrase has every locale, a note, and the same placeholders in each locale', () => {
    expect(checkPhraseLibrary()).toEqual([]);
  });

  it.each(PHRASE_IDS)('%s is complete', (id) => {
    const phrase = PHRASES[id];
    for (const locale of PHRASE_LOCALES) {
      expect(phrase[locale].trim(), `${id} ${locale}`).not.toBe('');
      expect(placeholdersOf(phrase[locale]), `${id} ${locale}`).toEqual(placeholdersOf(phrase.en));
    }
    expect(phrase.note.trim()).not.toBe('');
  });

  it('reports a library with a missing locale or diverging placeholders', () => {
    const problems = checkPhraseLibrary({
      a: { en: 'Hello {name}', de: 'Hallo', note: 'n' },
      b: { en: 'Hi', de: '', note: 'n' },
      c: { en: 'Hi', de: 'Hallo', note: '' },
    });
    expect(problems).toEqual([
      'a: de uses placeholders [] but en uses [name]',
      'b: de text is empty',
      'c: note is empty',
    ]);
  });

  it('cites the GDPR article for every lawful basis and right, in both languages', () => {
    for (const id of PHRASE_IDS.filter((id) => /^(basis\.[a-z_]+|right\.[a-z_]+)$/.test(id))) {
      expect(PHRASES[id].en, id).toMatch(/Art\. \d+(\(\d\))?(\([a-f]\))?.* GDPR/);
      expect(PHRASES[id].de, id).toMatch(/Art\. \d+( Abs\. \d)?( lit\. [a-f])?.* DSGVO/);
    }
  });

  it('uses the German legal terms, not transliterated English', () => {
    expect(PHRASES['policy.controller.heading'].de).toBe('Verantwortlicher');
    expect(PHRASES['policy.recipients.heading'].de).toContain('Auftragsverarbeiter');
    expect(PHRASES['table.legal_basis'].de).toBe('Rechtsgrundlage');
    expect(PHRASES['basis.legitimate_interest'].de).toContain('Berechtigtes Interesse');
    expect(PHRASES['basis.consent'].de).toContain('Einwilligung');
    expect(PHRASES['policy.withdraw.heading'].de).toContain('Widerruf');
  });
});

describe('imprint phrases', () => {
  it('use the conventional German headings and cite the provisions they rest on', () => {
    expect(PHRASES['imprint.title'].de).toBe('Impressum');
    expect(PHRASES['imprint.provider.heading'].de).toBe('Angaben gemäß § 5 DDG');
    expect(PHRASES['imprint.contact.heading'].de).toBe('Kontakt');
    expect(PHRASES['imprint.editorial.heading'].de).toBe('Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV');
    expect(PHRASES['imprint.vat.body'].de).toContain('§ 27a Umsatzsteuergesetz');
    expect(PHRASES['imprint.business_id.body'].de).toContain('§ 139c Abgabenordnung');
  });

  it('never cite the Telemediengesetz, which the DDG replaced in 2024', () => {
    for (const id of PHRASE_IDS.filter((id) => id.startsWith('imprint.'))) {
      for (const locale of PHRASE_LOCALES) expect(PHRASES[id][locale], `${id} ${locale}`).not.toMatch(/TMG|Telemediengesetz/);
    }
  });
});

describe('locales', () => {
  it('maps a registry locale to a phrase locale by base language', () => {
    expect(phraseLocaleFor('en')).toBe('en');
    expect(phraseLocaleFor('de-AT')).toBe('de');
    expect(phraseLocaleFor('EN_gb')).toBe('en');
    expect(phraseLocaleFor('fr')).toBeUndefined();
  });
});

describe('review status', () => {
  const id = 'policy.title';
  const review = (text: string): PhraseReview => ({ id, locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02', contentHash: phraseContentHash(text) });

  it('ships every phrase as a draft: nothing has been reviewed yet', () => {
    expect(PHRASE_REVIEWS).toEqual([]);
    for (const phraseId of PHRASE_IDS) for (const locale of PHRASE_LOCALES) expect(phraseStatus(phraseId, locale).status).toBe('draft');
  });

  it('is reviewed while the recorded hash matches the current text', () => {
    const status = phraseStatus(id, 'en', [review(PHRASES[id].en)]);
    expect(status).toEqual({ status: 'reviewed', review: review(PHRASES[id].en) });
    expect(phraseStatus(id, 'de', [review(PHRASES[id].en)]).status).toBe('draft');
  });

  it('falls back to draft when the text was edited after the review', () => {
    const stale = review('Privacy notice (old wording)');
    expect(phraseStatus(id, 'en', [stale])).toEqual({ status: 'draft', staleReview: stale });
  });

  it('records a review against the current text, replacing an older one, in a stable order', () => {
    const first = recordReview([], { id: 'right.access', locale: 'de', reviewer: 'A. Lawyer', date: '2026-01-02' });
    const second = recordReview(first, { id, locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02' });
    const third = recordReview(second, { id, locale: 'en', reviewer: 'B. Counsel', date: '2026-02-03' });
    expect(third.map((r) => `${r.id}/${r.locale}/${r.reviewer}`)).toEqual(['policy.title/en/B. Counsel', 'right.access/de/A. Lawyer']);
    expect(phraseStatus(id, 'en', third).status).toBe('reviewed');
    expect(first).toHaveLength(1);
  });

  it('refuses a review of a text that changed since the lawyer saw it, an unknown phrase, or a bad date', () => {
    const input = { id, locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02' } as const;
    expect(() => recordReview([], { ...input, expectedHash: phraseContentHash('something else') })).toThrow(/changed since/);
    expect(recordReview([], { ...input, expectedHash: phraseContentHash(PHRASES[id].en) })).toHaveLength(1);
    expect(() => recordReview([], { ...input, id: 'nope' as never })).toThrow(/unknown phrase/);
    expect(() => recordReview([], { ...input, date: 'yesterday' })).toThrow(/YYYY-MM-DD/);
    expect(() => recordReview([], { ...input, reviewer: ' ' })).toThrow(/reviewer/);
  });

  it('renders the reviews module the package ships, canonically', () => {
    expect(renderReviewsModule(PHRASE_REVIEWS)).toContain('export const PHRASE_REVIEWS: readonly PhraseReview[] = [];');
    const rendered = renderReviewsModule(recordReview([], { id, locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02' }));
    expect(rendered).toContain(`{ id: 'policy.title', locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02', contentHash: '${phraseContentHash(PHRASES[id].en)}' },`);
  });
});

describe('export for review', () => {
  it('is one Markdown table with a row per phrase: id, EN, DE, status', () => {
    const doc = exportPhrases();
    expect(doc).toContain('| Id | EN | DE | Status | Where it appears |');
    const rows = doc.split('\n').filter((line) => line.startsWith('| `'));
    expect(rows).toHaveLength(PHRASE_IDS.length);
    expect(doc).toContain('| `policy.title` | Privacy policy | Datenschutzerklärung | EN: draft `');
    expect(doc).toContain(`Library hash: \`${phraseLibraryHash()}\``);
    expect(doc).toContain(`${PHRASE_IDS.length * 2} of ${PHRASE_IDS.length * 2} texts are unreviewed`);
    expect(doc).toContain('not legal advice');
  });

  it('shows who reviewed a phrase and flags a stale review', () => {
    const reviews: PhraseReview[] = [
      { id: 'policy.title', locale: 'en', reviewer: 'A. Lawyer', date: '2026-01-02', contentHash: phraseContentHash(PHRASES['policy.title'].en) },
      { id: 'policy.title', locale: 'de', reviewer: 'A. Lawyer', date: '2026-01-02', contentHash: 'stale' },
    ];
    const row = exportPhrases({ reviews }).split('\n').find((line) => line.startsWith('| `policy.title`'));
    expect(row).toContain('EN: reviewed (A. Lawyer, 2026-01-02)');
    expect(row).toContain('DE: draft, text changed since the review by A. Lawyer on 2026-01-02');
  });

  it('is deterministic', () => {
    expect(exportPhrases()).toBe(exportPhrases());
  });
});

describe('phraser', () => {
  it('fills typed placeholders and records what it used', () => {
    const phraser = createPhraser('de');
    expect(phraser.t('duration.days', { count: 30 })).toBe('30 Tage');
    expect(phraser.t('policy.title')).toBe('Datenschutzerklärung');
    expect(phraser.used().map((use) => use.id)).toEqual(['duration.days', 'policy.title']);
    expect(phraser.used()[0]).toMatchObject({ locale: 'de', source: 'library', status: 'draft' });
    // @ts-expect-error a phrase with placeholders needs its parameters
    expect(() => phraser.t('duration.days')).toThrow(/missing placeholder "count"/);
    // @ts-expect-error unknown phrase id
    expect(() => phraser.t('nope')).toThrow(/unknown phrase/);
  });

  it('applies a project override and marks the use as an override', () => {
    const phraser = createPhraser('en', { overrides: { 'duration.days': { en: '{count} d' } } });
    expect(phraser.t('duration.days', { count: 2 })).toBe('2 d');
    expect(phraser.used()).toEqual([
      { id: 'duration.days', locale: 'en', source: 'override', status: 'draft', text: '{count} d', libraryText: '{count} days' },
    ]);
  });

  it('prefers an override for the exact registry locale over the base language', () => {
    const phraser = createPhraser('de', {
      registryLocale: 'de-AT',
      overrides: { 'policy.title': { de: 'Datenschutz', 'de-AT': 'Datenschutzinformation' } },
    });
    expect(phraser.t('policy.title')).toBe('Datenschutzinformation');
  });

  it("treats an override as reviewed only with the project's own review of exactly that text", () => {
    const text = 'Privacy notice';
    const reviewed = createPhraser('en', {
      overrides: { 'policy.title': { en: { text, review: { reviewer: 'Our counsel', date: '2026-05-01', contentHash: phraseContentHash(text) } } } },
    });
    reviewed.t('policy.title');
    expect(reviewed.used()[0]).toMatchObject({ source: 'override', status: 'reviewed' });

    const edited = createPhraser('en', {
      overrides: { 'policy.title': { en: { text: 'Privacy statement', review: { reviewer: 'Our counsel', date: '2026-05-01', contentHash: phraseContentHash(text) } } } },
    });
    edited.t('policy.title');
    expect(edited.used()[0]).toMatchObject({ source: 'override', status: 'draft' });
  });

  it('rejects overrides for unknown phrases, unknown placeholders and empty texts', () => {
    expect(
      checkOverrides({
        'no.such.phrase': { en: 'x' },
        'duration.days': { en: '{n} days', de: '{count} Tage' },
        'policy.title': { en: '  ' },
      }),
    ).toEqual([
      { id: 'duration.days', locale: 'en', reason: 'uses the placeholder {n}, which the phrase does not have (it has: count)' },
      { id: 'no.such.phrase', locale: 'en', reason: 'there is no phrase with this id' },
      { id: 'policy.title', locale: 'en', reason: 'the text is empty' },
    ]);
  });

  it('never applies a rejected override', () => {
    const phraser = createPhraser('en', { overrides: { 'duration.days': { en: '{n} days' } } });
    expect(phraser.t('duration.days', { count: 3 })).toBe('3 days');
    expect(phraser.used()[0]).toMatchObject({ source: 'library' });
  });
});
