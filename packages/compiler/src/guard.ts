import type { GuardEntry, GuardManifest, Registry } from '@consent-kit/schema';
import { CONSENT_COOKIE_NAME } from './cookieconsent.ts';
import { compareStrings, consentCategoriesOf, consentPurposeIds, consentServiceOf, sortById, urlPrefixOf } from './internal.ts';

/**
 * What the runtime guard needs: every declared cookie, storage key, IndexedDB
 * database, script/iframe origin and endpoint/pixel origin, with the consent
 * categories that must ALL be accepted before it may be used (empty = always
 * allowed).
 *
 * An entry that requires consent and whose artefact has a processor also carries
 * `service`, the processor id: `cookieConsentConfig` emits a toggle under that
 * key in each of the entry's categories, and the guard requires it in all of them.
 *
 * Entries are sorted by artefact id. Script, iframe, endpoint and pixel entries
 * carry the declared URL as a prefix, origin + path without query and hash (see
 * the matching contract on `GuardManifest`; the longest matching prefix wins):
 *  - a script's `src` names one file, so its entry is that file's full path;
 *  - an iframe's `src` and an endpoint's or pixel's `url` are prefixes as
 *    declared, so two endpoints on one origin keep their own consent
 *    requirements, and a path nothing declares is undeclared even on a declared
 *    origin. A bare origin stays a bare origin and covers every path on it;
 *  - a site-relative path stays site-relative.
 *  - stylesheets, fonts and media files are listed with the endpoints, as declared
 *    network destinations. The guard does not police them: it has no hook for a
 *    `<link>`, a CSS `url()` or a `<video>`, and they are never consent-gated. The
 *    entries are there so that the audit, which matches against this manifest,
 *    knows a declared load from an undeclared one. Stopping an undeclared one is
 *    the Content-Security-Policy's job.
 * (The Content-Security-Policy, by contrast, stays origin-level: see `csp.ts`.)
 * CookieConsent's own `cc_cookie` is added as always-allowed unless the registry
 * declares a cookie with that exact name.
 */
export function guardManifest(registry: Registry): GuardManifest {
  const consentIds = consentPurposeIds(registry);
  const manifest: GuardManifest = {
    cookies: [],
    localStorage: [],
    sessionStorage: [],
    indexedDB: [],
    scripts: [],
    iframes: [],
    endpoints: [],
  };
  const storageList = { local: manifest.localStorage, session: manifest.sessionStorage, indexeddb: manifest.indexedDB };

  for (const artefact of sortById(registry.artefacts)) {
    const categories = consentCategoriesOf(artefact, consentIds);
    const service = consentServiceOf(artefact, categories);
    const matcher = (name: string | undefined, pattern: string | undefined): GuardEntry => {
      const entry: GuardEntry =
        pattern !== undefined && name === undefined
          ? { id: artefact.id, pattern, categories }
          : { id: artefact.id, name: name ?? '', categories };
      if (service !== undefined) entry.service = service;
      return entry;
    };

    switch (artefact.kind) {
      case 'cookie':
        manifest.cookies.push(matcher(artefact.name, artefact.pattern));
        break;
      case 'storage':
        storageList[artefact.area].push(matcher(artefact.key, artefact.pattern));
        break;
      case 'script':
        manifest.scripts.push(matcher(urlPrefixOf(artefact.src), undefined));
        break;
      case 'iframe':
        manifest.iframes.push(matcher(urlPrefixOf(artefact.src), undefined));
        break;
      case 'pixel':
      case 'endpoint':
        manifest.endpoints.push(matcher(urlPrefixOf(artefact.url), undefined));
        break;
      case 'stylesheet':
      case 'font':
      case 'media':
        // Never gated (the validator refuses a consent purpose on them), so `categories` is empty.
        manifest.endpoints.push(matcher(urlPrefixOf(artefact.src), undefined));
        break;
    }
  }

  if (!manifest.cookies.some((entry) => entry.name === CONSENT_COOKIE_NAME)) {
    manifest.cookies.push({ id: CONSENT_COOKIE_NAME, name: CONSENT_COOKIE_NAME, categories: [] });
    manifest.cookies.sort((a, b) => compareStrings(a.id, b.id));
  }
  return manifest;
}
