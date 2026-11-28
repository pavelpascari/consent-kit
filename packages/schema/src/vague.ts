/**
 * Vague purpose text.
 *
 * The EDPB rejects purposes such as "improving users' experience" or
 * "marketing purposes" as not specific enough for valid consent. We fail a
 * consent purpose whose description is *nothing more than* one of the stock
 * phrases below. The match is deliberately conservative: the description is
 * normalised (lower-cased, punctuation and filler words removed) and must then
 * equal a normalised phrase in full. A sentence that says something specific
 * and merely contains the word "analytics" passes.
 *
 * Keep this list short. Add a phrase only when it is a recognisable stock
 * formula, not because it is merely short.
 */
export const VAGUE_PURPOSE_PHRASES: readonly string[] = [
  // English
  'improving user experience',
  "improving users' experience",
  'improve user experience',
  'better user experience',
  'marketing purposes',
  'marketing',
  'analytics',
  'analytics purposes',
  'statistics',
  'to improve our services',
  'improving our services',
  // German
  'Verbesserung der Nutzererfahrung',
  'Verbesserung des Nutzererlebnisses',
  'Marketingzwecke',
  'Marketing',
  'Analyse',
  'Analysezwecke',
  'Statistik',
  'Verbesserung unserer Dienste',
  'um unsere Dienste zu verbessern',
];

/**
 * Words that add no specificity. Dropped from both the description and the
 * phrases before comparing, so "We use this for marketing purposes." still
 * reduces to the stock phrase "marketing purposes".
 */
const FILLER_WORDS: ReadonlySet<string> = new Set([
  // English
  'we', 'use', 'uses', 'used', 'using', 'this', 'that', 'these', 'it', 'is', 'are', 'for', 'to',
  'the', 'a', 'an', 'our', 'your', 'and', 'data', 'information', 'cookies', 'in', 'order', 'of',
  // German
  'wir', 'verwenden', 'nutzen', 'dies', 'diese', 'dieser', 'daten', 'informationen', 'für',
  'fuer', 'zu', 'zur', 'zum', 'um', 'der', 'die', 'das', 'des', 'den', 'dem', 'und', 'ihre',
  'ihrer', 'unsere', 'unserer', 'unseres', 'wird', 'werden', 'verwendet', 'genutzt',
]);

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter((word) => word !== '' && !FILLER_WORDS.has(word))
    .join(' ');
}

const NORMALISED_PHRASES = new Map(VAGUE_PURPOSE_PHRASES.map((phrase) => [normalise(phrase), phrase]));

/**
 * Returns the stock phrase the text amounts to, or `undefined` when the text
 * says something more specific.
 */
export function matchVaguePhrase(text: string): string | undefined {
  return NORMALISED_PHRASES.get(normalise(text));
}

/**
 * Stock non-reasons, for fields that require a reason (`receipts.optOut.reason`).
 * Same rule as the purpose phrases: the reason fails only when it amounts to
 * nothing more than one of these, after normalising. Keep this list short too.
 */
export const VAGUE_REASON_PHRASES: readonly string[] = [
  // English
  'n/a',
  'na',
  'none',
  'no reason',
  'not needed',
  'not required',
  'not necessary',
  'not applicable',
  'unnecessary',
  'todo',
  'tbd',
  'later',
  'skip',
  // German
  'keine',
  'kein Grund',
  'nicht nötig',
  'nicht notwendig',
  'nicht erforderlich',
  'nicht benötigt',
  'entfällt',
  'später',
];

const NORMALISED_REASONS = new Map(VAGUE_REASON_PHRASES.map((phrase) => [normalise(phrase), phrase]));

/**
 * Returns the stock phrase a reason amounts to ("" for a reason of punctuation and
 * filler words only), or `undefined` when it says something.
 */
export function matchVagueReason(text: string): string | undefined {
  const normalised = normalise(text);
  return normalised === '' ? '' : NORMALISED_REASONS.get(normalised);
}
