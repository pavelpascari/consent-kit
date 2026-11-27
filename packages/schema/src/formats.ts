/**
 * String formats shared by the JSON Schema (as `pattern`) and the validator.
 */

/** Ids: lowercase, start with a letter, then letters, digits, "_" or "-". */
export const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;

/** BCP 47-ish language tag: "en", "de", "pt-BR". */
export const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** ISO 3166-1 alpha-2, upper case. */
export const COUNTRY_PATTERN = /^[A-Z]{2}$/;

/** "session", "until-withdrawn", "<n>d" or "<n>d-after-<event>". */
export const RETENTION_PATTERN = /^(session|until-withdrawn|[1-9][0-9]*d(-after-[a-z][a-z0-9_-]*)?)$/;

/** "session" or "<n>d". */
export const COOKIE_DURATION_PATTERN = /^(session|[1-9][0-9]*d)$/;

/** "persistent" or "<n>d". */
export const STORAGE_DURATION_PATTERN = /^(persistent|[1-9][0-9]*d)$/;

/**
 * EU-27 plus the EEA states Iceland, Liechtenstein and Norway.
 * A processor in any other country needs a `transferMechanism`.
 */
export const EEA_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE',
  'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
]);

/** True for "https://host/…", "//host/…" and any other scheme-qualified URL. */
export function isAbsoluteUrl(value: string): boolean {
  return /^([a-z][a-z0-9+.-]*:)?\/\//i.test(value);
}
