/**
 * The only text comparison the diff attempts: is a rewording provably meaning-neutral?
 *
 * Two strings are meaning-neutral when they differ only in letter case, in runs of whitespace,
 * or in punctuation that does not touch a digit. Everything else is a change of wording, which
 * the compiler cannot judge and therefore treats as material. No cleverer NLP on purpose.
 */

/** A punctuation character with no decimal digit on either side. */
const FREE_PUNCTUATION = /(?<!\p{Nd})\p{P}(?!\p{Nd})/gu;

/**
 * Canonical form used for the comparison. Punctuation becomes a space rather than vanishing, so
 * "non-essential" matches "non essential" but "don't" does not match "dont"; whitespace collapses
 * but is never removed, so "not able" does not match "notable". Punctuation beside a digit stays,
 * because "1.5" / "15" and "30-90" / "3090" are different numbers. Symbols (%, +, <, currency)
 * are not punctuation and always stay.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(FREE_PUNCTUATION, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function isMeaningNeutral(before: string, after: string): boolean {
  return normalizeText(before) === normalizeText(after);
}
