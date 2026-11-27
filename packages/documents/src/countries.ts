import type { PhraseLocale } from './phrases/phrases.ts';

/**
 * Country names for the EU/EEA states and the third countries most often seen in a processor
 * list. A built-in table instead of `Intl.DisplayNames`, so that generated documents do not
 * change with the ICU data of the Node version that built them. Any other code is printed as is.
 */
const COUNTRIES: Readonly<Record<string, readonly [en: string, de: string]>> = {
  AT: ['Austria', 'Österreich'],
  BE: ['Belgium', 'Belgien'],
  BG: ['Bulgaria', 'Bulgarien'],
  HR: ['Croatia', 'Kroatien'],
  CY: ['Cyprus', 'Zypern'],
  CZ: ['Czechia', 'Tschechien'],
  DK: ['Denmark', 'Dänemark'],
  EE: ['Estonia', 'Estland'],
  FI: ['Finland', 'Finnland'],
  FR: ['France', 'Frankreich'],
  DE: ['Germany', 'Deutschland'],
  GR: ['Greece', 'Griechenland'],
  HU: ['Hungary', 'Ungarn'],
  IE: ['Ireland', 'Irland'],
  IT: ['Italy', 'Italien'],
  LV: ['Latvia', 'Lettland'],
  LT: ['Lithuania', 'Litauen'],
  LU: ['Luxembourg', 'Luxemburg'],
  MT: ['Malta', 'Malta'],
  NL: ['Netherlands', 'Niederlande'],
  PL: ['Poland', 'Polen'],
  PT: ['Portugal', 'Portugal'],
  RO: ['Romania', 'Rumänien'],
  SK: ['Slovakia', 'Slowakei'],
  SI: ['Slovenia', 'Slowenien'],
  ES: ['Spain', 'Spanien'],
  SE: ['Sweden', 'Schweden'],
  IS: ['Iceland', 'Island'],
  LI: ['Liechtenstein', 'Liechtenstein'],
  NO: ['Norway', 'Norwegen'],
  AU: ['Australia', 'Australien'],
  BR: ['Brazil', 'Brasilien'],
  CA: ['Canada', 'Kanada'],
  CH: ['Switzerland', 'Schweiz'],
  GB: ['United Kingdom', 'Vereinigtes Königreich'],
  IL: ['Israel', 'Israel'],
  IN: ['India', 'Indien'],
  JP: ['Japan', 'Japan'],
  KR: ['South Korea', 'Südkorea'],
  NZ: ['New Zealand', 'Neuseeland'],
  SG: ['Singapore', 'Singapur'],
  US: ['United States', 'Vereinigte Staaten'],
};

/** "United States (US)"; just the code when the table has no name for it. */
export function countryName(code: string, locale: PhraseLocale): string {
  const names = COUNTRIES[code];
  if (!names) return code;
  return `${locale === 'de' ? names[1] : names[0]} (${code})`;
}
