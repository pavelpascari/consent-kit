/**
 * String formats shared by the JSON Schema (as `pattern`) and the validator.
 */

/** Ids: lowercase, start with a letter, then letters, digits, "_" or "-". */
export const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;

/** BCP 47-ish language tag: "en", "de", "pt-BR". */
export const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** ISO 3166-1 alpha-2, upper case. */
export const COUNTRY_PATTERN = /^[A-Z]{2}$/;

/** "session", "until-withdrawn", "<n>d", "<n>y", or either of the last two followed by "-after-<event>". */
export const RETENTION_PATTERN = /^(session|until-withdrawn|[1-9][0-9]*[dy](-after-[a-z][a-z0-9_-]*)?)$/;

/** How long a closed subject request is kept: "<n>d" or "<n>y", counted from its closing. */
export const SUBJECT_REQUEST_RETENTION_PATTERN = /^[1-9][0-9]*[dy]$/;

/**
 * An email address as consent-kit accepts it in the registry and in a subject request: one
 * "@", a local part of printable ASCII without spaces, quotes, angle brackets or commas, and a
 * domain of at least two dot-separated labels. Deliberately narrower than RFC 5322: an address
 * that needs quoting is not one a request form should take, and nothing here may smuggle a
 * second header or recipient into an email.
 */
export const EMAIL_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** The longest email address accepted (RFC 5321's path limit, less the angle brackets). */
export const MAX_EMAIL_LENGTH = 254;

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

const SITE_PLACEHOLDER = 'https://consent-kit-site.invalid';

/**
 * Where a declared URL points, decided the way a browser decides it: by parsing, never by
 * looking at the first characters.
 *
 *  - `site`: a site-relative path (starts with one "/", resolves to the site's own origin).
 *  - `remote`: anything that resolves to another origin, including "//host/…". `url` is
 *    the parsed URL; its protocol is not checked here.
 *  - `invalid`: not usable as a declaration. Backslashes, whitespace and control characters
 *    are refused outright: browsers read "/\\host" as "//host" and strip tabs and line
 *    breaks, so such a value names a different place than it appears to. A path that does
 *    not start with "/" is refused too, because it would resolve against each page's URL.
 */
export type UrlLocation = { where: 'site'; pathname: string } | { where: 'remote'; url: URL } | { where: 'invalid'; problem: string };

export function locateUrl(value: string): UrlLocation {
  if (/[\\\x00-\x20\x7f]/.test(value)) {
    return { where: 'invalid', problem: 'it contains a backslash, whitespace or a control character, which browsers rewrite or strip, so it does not point where it appears to' };
  }
  let url: URL;
  try {
    url = new URL(value, SITE_PLACEHOLDER);
  } catch {
    return { where: 'invalid', problem: 'it is not a valid URL' };
  }
  if (url.origin !== SITE_PLACEHOLDER) return { where: 'remote', url };
  // Resolved to the placeholder: only a path that starts with "/" is site-relative. (The
  // placeholder origin written out in full is someone else's host, like any other.)
  if (value.startsWith('/')) return { where: 'site', pathname: url.pathname };
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return { where: 'remote', url };
  return { where: 'invalid', problem: 'it is neither an absolute URL nor a site-relative path starting with "/"' };
}

/** True for an http(s) URL on another origin than the site: "https://host/…" and "//host/…". Decided by parsing. */
export function isAbsoluteUrl(value: string): boolean {
  const location = locateUrl(value);
  return location.where === 'remote' && /^https?:$/.test(location.url.protocol);
}

/**
 * THE path-prefix rule, shared by everything that asks "is this URL under that declared
 * one": the guard manifest's matching contract (guard runtime, audit), `consentEmbed`, and
 * the validator. Whole path segments only:
 *
 *  - the paths are equal, or
 *  - the declared path ends in "/" and the target starts with it, or
 *  - the target continues the declared path with a "/".
 *
 * So "/collect" covers "/collect" and "/collect/x" (and "/collect?x=1", whose pathname is
 * "/collect"), but neither "/collector" nor "/collect-evil"; "/collect/" covers
 * "/collect/x" but not "/collect". A bare origin has the path "/", which ends in "/" and
 * therefore covers every path on the origin, as does the site-relative prefix "/".
 */
export function pathCovers(declaredPath: string, targetPath: string): boolean {
  if (targetPath === declaredPath) return true;
  if (declaredPath.endsWith('/')) return targetPath.startsWith(declaredPath);
  return targetPath.startsWith(`${declaredPath}/`);
}
