import { readCookie } from './storage.ts';
import type { IsAccepted } from './types.ts';

/**
 * An `IsAccepted` that reads CookieConsent v3's own consent cookie on every call,
 * so this package needs no import of the library. The cookie holds URL-encoded JSON
 * with `categories: string[]` and `services: { [category]: string[] }`.
 *
 * Fails closed: no document, no cookie, or anything unparseable or of the wrong
 * shape means "not accepted".
 */
export function cookieConsentAccepted(cookieName = 'cc_cookie', doc?: { cookie: string }): IsAccepted {
  return (category, service) => {
    try {
      const source = doc ?? (globalThis as { document?: { cookie: string } }).document;
      const raw = source ? readCookie(source.cookie, cookieName) : undefined;
      if (raw === undefined) return false;
      const consent: unknown = JSON.parse(raw);
      if (typeof consent !== 'object' || consent === null) return false;
      const { categories, services } = consent as { categories?: unknown; services?: unknown };
      if (!Array.isArray(categories) || !categories.includes(category)) return false;
      if (service === undefined) return true;
      if (typeof services !== 'object' || services === null || !Object.hasOwn(services, category)) return false;
      const accepted: unknown = (services as Record<string, unknown>)[category];
      return Array.isArray(accepted) && accepted.includes(service);
    } catch {
      return false;
    }
  };
}
