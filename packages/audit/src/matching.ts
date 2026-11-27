import { guardManifest } from '@consent-kit/compiler';
import { pathCovers, type GuardEntry, type GuardManifest, type Registry } from '@consent-kit/schema';
import type { ObservedKind } from './types.ts';

/**
 * What the registry declares, in the form the runtime guard uses: the audit
 * matches against the compiled `GuardManifest`, so "declared" means the same
 * thing here as in the page.
 */
export interface Declared {
  manifest: GuardManifest;
  /** Origin of the audited site; site-relative entries resolve against it. */
  siteOrigin: string;
  /** Ids of the consent purposes: CookieConsent's toggleable categories. */
  consentCategories: string[];
  /** Ids of the artefacts written in the registry (the manifest may add CookieConsent's own cookie). */
  registryIds: Set<string>;
}

const LIST_OF: Record<ObservedKind, keyof GuardManifest> = {
  cookie: 'cookies',
  localStorage: 'localStorage',
  sessionStorage: 'sessionStorage',
  indexedDB: 'indexedDB',
  script: 'scripts',
  iframe: 'iframes',
  request: 'endpoints',
};

const URL_KINDS: ReadonlySet<ObservedKind> = new Set(['script', 'iframe', 'request']);

export function isUrlKind(kind: ObservedKind): boolean {
  return URL_KINDS.has(kind);
}

export function declare(registry: Registry, siteUrl: string): Declared {
  return {
    manifest: guardManifest(registry),
    siteOrigin: new URL(siteUrl).origin,
    consentCategories: registry.purposes.filter((p) => p.basis === 'consent').map((p) => p.id),
    registryIds: new Set(registry.artefacts.map((a) => a.id)),
  };
}

export interface Match {
  /** The entry the guard would pick, or null when nothing declares the key. */
  entry: GuardEntry | null;
  /** Every entry of the kind's list that matches: all of them count as exercised. */
  all: GuardEntry[];
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function safeRegExp(source: string): RegExp | null {
  try {
    return new RegExp(source);
  } catch {
    return null; // The guard drops a broken entry too: what it would have matched is undeclared.
  }
}

/**
 * The `GuardManifest` matching contract (see its comment in @consent-kit/schema):
 *  - cookies and storage: `name` exactly, else the first `pattern` that matches the whole key;
 *  - URLs: `name` is an origin, an absolute URL prefix or a site-relative path
 *    prefix; origin must be equal and the pathname must be under the prefix's
 *    path by whole segments (`pathCovers`: "/collect" covers "/collect/x", not
 *    "/collector"); the longest prefix wins; `pattern` is tested against origin + pathname.
 *
 * For URL kinds `key` is the absolute URL (query and hash are ignored).
 */
export function match(declared: Declared, kind: ObservedKind, key: string): Match {
  const entries = declared.manifest[LIST_OF[kind]] ?? [];
  const all: GuardEntry[] = [];
  let entry: GuardEntry | null = null;

  if (isUrlKind(kind)) {
    const url = parseUrl(key);
    let bestLength = -1;
    if (url && url.origin !== 'null') {
      for (const candidate of entries) {
        if (candidate.pattern !== undefined || candidate.name === undefined) continue;
        const relative = candidate.name.startsWith('/') && !candidate.name.startsWith('//');
        const prefix = parseUrl(relative ? declared.siteOrigin + candidate.name : candidate.name);
        if (!prefix || prefix.origin !== url.origin || !pathCovers(prefix.pathname, url.pathname)) continue;
        all.push(candidate);
        if (prefix.pathname.length > bestLength) {
          bestLength = prefix.pathname.length;
          entry = candidate;
        }
      }
    }
    const target = url ? url.origin + url.pathname : key;
    for (const candidate of entries) {
      if (candidate.pattern === undefined || !safeRegExp(candidate.pattern)?.test(target)) continue;
      all.push(candidate);
      entry ??= candidate;
    }
    return { entry, all };
  }

  for (const candidate of entries) {
    if (candidate.pattern === undefined && candidate.name === key) {
      all.push(candidate);
      entry ??= candidate;
    }
  }
  for (const candidate of entries) {
    if (candidate.pattern !== undefined && safeRegExp(candidate.pattern)?.test(key)) {
      all.push(candidate);
      entry ??= candidate;
    }
  }
  return { entry, all };
}

export type Verdict =
  /**
   * First-party traffic that no site-relative artefact declares: the site's own
   * pages and assets. The runtime guard makes the same call for scripts and
   * iframes (its `first-party` reason); a same-origin entry that does match is
   * `declared` here and gated there.
   */
  | { status: 'ignored' }
  | { status: 'undeclared' }
  | {
      status: 'declared';
      entry: GuardEntry;
      /** Ids of every matching entry. */
      exercised: string[];
      /** Required categories that were not granted. Empty means the observation was allowed. */
      missing: string[];
    };

/**
 * Judges one observation against the registry and the categories the audit had
 * granted at the time. The audit grants whole categories through the banner, so
 * every service inside a granted category is on; services are not judged separately.
 */
export function classify(declared: Declared, kind: ObservedKind, key: string, granted: Iterable<string>): Verdict {
  const { entry, all } = match(declared, kind, key);
  if (!entry) {
    if (isUrlKind(kind) && parseUrl(key)?.origin === declared.siteOrigin) return { status: 'ignored' };
    return { status: 'undeclared' };
  }
  const grantedSet = new Set(granted);
  return {
    status: 'declared',
    entry,
    exercised: all.map((e) => e.id),
    missing: entry.categories.filter((category) => !grantedSet.has(category)),
  };
}

export interface DeclaredArtefact {
  id: string;
  kind: ObservedKind;
  /** Name, URL prefix or `/pattern/`, for messages. */
  label: string;
  categories: string[];
}

/** Every manifest entry with the kind it is observed as. */
export function declaredArtefacts(declared: Declared): DeclaredArtefact[] {
  const out: DeclaredArtefact[] = [];
  for (const kind of Object.keys(LIST_OF) as ObservedKind[]) {
    for (const entry of declared.manifest[LIST_OF[kind]] ?? []) {
      out.push({
        id: entry.id,
        kind,
        label: entry.pattern !== undefined ? `/${entry.pattern}/` : (entry.name ?? entry.id),
        categories: entry.categories,
      });
    }
  }
  return out;
}

/**
 * The artefacts that granting `category` ALONE should activate: bound to that
 * consent category and to no other (an artefact that needs two categories stays
 * off until both are granted).
 */
export function expectedFor(declared: Declared, category: string): DeclaredArtefact[] {
  return declaredArtefacts(declared).filter((a) => a.categories.length > 0 && a.categories.every((c) => c === category));
}

/** Artefacts that need `category` (possibly among others): what withdrawal of it must clean up. */
export function boundTo(declared: Declared, category: string): DeclaredArtefact[] {
  return declaredArtefacts(declared).filter((a) => a.categories.includes(category));
}
