import type { Artefact, LocalizedText, Registry } from '@consent-kit/schema';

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

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The origin of an absolute or protocol-relative URL, or `null` for a site-relative
 * path (which is same-origin). Throws on URLs without a usable network origin
 * (`data:`, `javascript:`, malformed), since those must never reach a CSP or the guard.
 */
export function originOf(url: string): string | null {
  const trimmed = url.trim();
  const absolute = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (!ABSOLUTE_URL.test(absolute)) return null;
  let origin: string;
  try {
    origin = new URL(absolute).origin;
  } catch {
    throw new Error(`consent-kit: "${url}" is not a valid URL`);
  }
  if (origin === 'null') {
    throw new Error(`consent-kit: "${url}" has no network origin; only http(s) and ws(s) URLs can be declared`);
  }
  return origin;
}

/**
 * A declared URL as a `GuardManifest` URL prefix: origin + pathname, without
 * query and hash. A bare origin (no path, or just "/") stays a bare origin, which
 * matches every path on it. A site-relative path is kept site-relative. Throws
 * like `originOf` on URLs without a usable network origin.
 */
export function urlPrefixOf(url: string): string {
  const trimmed = url.trim();
  const origin = originOf(trimmed);
  if (origin === null) return trimmed.replace(/[?#].*$/s, '');
  const { pathname } = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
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
