import { locateUrl, type Artefact, type LocalizedText, type Registry } from '@consent-kit/schema';

/** Locale-independent string ordering (UTF-16 code units), so output never depends on the build machine's ICU. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareStrings);
}

export function sortById<T extends { id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => compareStrings(a.id, b.id));
}

/** Ids of the purposes whose lawful basis is consent: the only ones that become toggleable categories. */
export function consentPurposeIds(registry: Registry): Set<string> {
  return new Set(registry.purposes.filter((p) => p.basis === 'consent').map((p) => p.id));
}

/**
 * The consent purposes an artefact is bound to, sorted. Empty means the artefact
 * runs under non-consent bases only and is always allowed.
 *
 * Rule for artefacts bound to several consent purposes: ALL of them are required.
 */
export function consentCategoriesOf(artefact: Artefact, consentIds: ReadonlySet<string>): string[] {
  return sortedUnique(artefact.purposes.filter((id) => consentIds.has(id)));
}

/**
 * The CookieConsent service an artefact belongs to within each of its consent
 * categories: its processor id. This one key is used for `categories[c].services`
 * in the generated config, for `data-service` on script tags, and for
 * `GuardEntry.service`; they must never diverge. `undefined` when the artefact
 * has no processor, or no consent category (the read-only category has no services).
 */
export function consentServiceOf(artefact: Artefact, categories: readonly string[]): string | undefined {
  return categories.length > 0 ? artefact.processor : undefined;
}

/**
 * The origin of an absolute or protocol-relative URL, or `null` for a site-relative
 * path (which is same-origin). Decided by parsing (`locateUrl`), never by the first
 * characters. Throws on URLs without a usable network origin (`data:`, `javascript:`,
 * malformed) and on URLs a browser reads differently from how they are written
 * (a backslash, whitespace, a control character), since those must never reach a CSP
 * or the guard. The validator rejects all of them before the compiler sees them.
 */
export function originOf(url: string): string | null {
  const location = locateUrl(url);
  if (location.where === 'invalid') throw new Error(`consent-kit: "${url}" is not a valid URL: ${location.problem}`);
  if (location.where === 'site') return null;
  if (location.url.origin === 'null') {
    throw new Error(`consent-kit: "${url}" has no network origin; only http(s) and ws(s) URLs can be declared`);
  }
  return location.url.origin;
}

/**
 * A declared URL as a `GuardManifest` URL prefix: origin + pathname, without
 * query and hash. A bare origin (no path, or just "/") stays a bare origin, which
 * matches every path on it. A site-relative path is kept site-relative. Throws
 * like `originOf` on URLs without a usable network origin.
 */
export function urlPrefixOf(url: string): string {
  const origin = originOf(url);
  if (origin === null) return url.replace(/[?#].*$/s, '');
  const location = locateUrl(url);
  const pathname = location.where === 'remote' ? location.url.pathname : '/';
  return pathname === '/' ? origin : origin + pathname;
}

/** Text for a locale, falling back to the registry's default locale, then to any available text. */
export function localize(text: LocalizedText | undefined, locale: string, defaultLocale: string): string | undefined {
  if (!text) return undefined;
  return text[locale] ?? text[defaultLocale] ?? Object.values(text)[0];
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
