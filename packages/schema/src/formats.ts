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

/** The directives of the generated Content-Security-Policy that a registry may loosen. */
export const CSP_DIRECTIVES = [
  'default-src',
  'script-src',
  'style-src',
  'font-src',
  'img-src',
  'connect-src',
  'frame-src',
  'media-src',
  'worker-src',
  'manifest-src',
  'object-src',
  'base-uri',
  'form-action',
  'frame-ancestors',
] as const;

const CSP_KEYWORDS = new Set([
  "'self'",
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'unsafe-hashes'",
  "'wasm-unsafe-eval'",
  "'strict-dynamic'",
  "'report-sample'",
]);
const CSP_HASH = /^'sha(256|384|512)-[A-Za-z0-9+/_-]+={0,2}'$/;
const CSP_NONCE = /^'nonce-[A-Za-z0-9+/_{}.-]+={0,2}'$/;
const CSP_SCHEME = /^[a-z][a-z0-9+.-]*:$/;
const CSP_HOST = /^([a-z][a-z0-9+.-]*:\/\/)?(\*|(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*)(:([0-9]+|\*))?(\/[A-Za-z0-9._~!$&'()*+=:@%/-]*)?$/;

/**
 * True for one well-formed CSP source expression: a quoted keyword, a nonce or hash, a
 * scheme ("data:"), or a host with optional scheme, wildcard, port and path. Anything with
 * whitespace, ";" or "," is refused, so a value can never smuggle in another directive.
 */
export function isCspSource(value: string): boolean {
  if (/[\s;,]/.test(value) || value === '') return false;
  if (value.startsWith("'")) return CSP_KEYWORDS.has(value) || CSP_HASH.test(value) || CSP_NONCE.test(value);
  // A keyword without its quotes would be read by the browser as a host name: the classic silent mistake.
  if (CSP_KEYWORDS.has(`'${value}'`) || value === 'none' || /^(nonce|sha(256|384|512))-/.test(value)) return false;
  return CSP_SCHEME.test(value) || CSP_HOST.test(value);
}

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
