/**
 * The inspector's judgement, without the DOM: given what the browser shows (a resource
 * timing entry, a cookie name, a guard observation, a CSP violation) and the guard
 * manifest that `consent-kit build` generates from the registry, say in plain words what
 * happened, whether it was allowed or blocked, and which registry artefact it was.
 *
 * Pure functions only, so that `npm test` can check them in Node.
 */

export interface ManifestEntry {
  id: string;
  name?: string;
  pattern?: string;
  categories: string[];
  service?: string;
}

/** The parts of `guard-manifest.json` the inspector reads. */
export interface Manifest {
  cookies: ManifestEntry[];
  localStorage: ManifestEntry[];
  sessionStorage: ManifestEntry[];
  scripts: ManifestEntry[];
  iframes: ManifestEntry[];
  endpoints: ManifestEntry[];
}

/** ok: allowed. blocked: stopped, or something that should not have happened. recorded: let through and noted. */
export type Tone = 'ok' | 'blocked' | 'recorded';

export interface Line {
  /** Identity of the line: the same thing seen again updates it instead of adding one. */
  key: string;
  tone: Tone;
  /** The short verdict, e.g. "Allowed", "Blocked". Shown as text, not only as a colour. */
  verdict: string;
  /** What it is, e.g. "Script vendor.consent-kit.com/stats.js". */
  subject: string;
  /** Why, in plain words. */
  detail: string;
  /** The registry artefact id, when the thing is declared. */
  artefact?: string;
}

export type IsAccepted = (category: string) => boolean;

/** Display names of the consent categories, by id; ids are shown where a name is missing. */
export type CategoryTitles = Readonly<Record<string, string>>;

/** The guard's path rule, whole segments only: "/collect" covers "/collect/x", not "/collector". */
export function pathCovers(prefix: string, path: string): boolean {
  if (path === prefix) return true;
  if (!path.startsWith(prefix)) return false;
  return prefix.endsWith('/') || path.charAt(prefix.length) === '/';
}

/** The manifest entry declaring a URL: same origin, longest covering path. */
export function matchUrl(entries: readonly ManifestEntry[], url: URL): ManifestEntry | undefined {
  let best: { entry: ManifestEntry; length: number } | undefined;
  for (const entry of entries) {
    if (entry.pattern !== undefined) {
      if (new RegExp(entry.pattern).test(url.origin + url.pathname)) return entry;
      continue;
    }
    if (entry.name === undefined) continue;
    let declared: URL;
    try {
      declared = new URL(entry.name, url.origin);
    } catch {
      continue;
    }
    if (declared.origin !== url.origin || !pathCovers(declared.pathname, url.pathname)) continue;
    if (best === undefined || declared.pathname.length > best.length) best = { entry, length: declared.pathname.length };
  }
  return best?.entry;
}

/** The manifest entry declaring a cookie or storage key: by exact name, then by pattern. */
export function matchName(entries: readonly ManifestEntry[], name: string): ManifestEntry | undefined {
  return entries.find((entry) => entry.name === name) ?? entries.find((entry) => entry.pattern !== undefined && new RegExp(entry.pattern).test(name));
}

function titleOf(titles: CategoryTitles, category: string): string {
  return titles[category] ?? category;
}

function needs(entry: ManifestEntry, titles: CategoryTitles): string {
  return entry.categories.map((category) => `“${titleOf(titles, category)}”`).join(' and ');
}

function missing(entry: ManifestEntry, isAccepted: IsAccepted): string[] {
  return entry.categories.filter((category) => !isAccepted(category));
}

function shortUrl(url: URL): string {
  return url.host + (url.pathname === '/' ? '' : url.pathname);
}

const INITIATOR_LABELS: Record<string, string> = {
  script: 'Script',
  iframe: 'Embedded page',
  beacon: 'Beacon',
  fetch: 'Request',
  xmlhttprequest: 'Request',
  link: 'Stylesheet',
  css: 'File from a stylesheet',
  img: 'Image',
};

/**
 * A request the page made to another origin (a PerformanceResourceTiming entry). Returns
 * null for the page's own origin, which the registry does not declare and the policy allows.
 * A request is never "blocked" here: a blocked one has no timing entry, and shows up as a
 * guard or policy line instead.
 */
export function describeRequest(
  entry: { name: string; initiatorType: string },
  manifest: Manifest,
  isAccepted: IsAccepted,
  pageOrigin: string,
  titles: CategoryTitles = {},
): Line | null {
  let url: URL;
  try {
    url = new URL(entry.name);
  } catch {
    return null;
  }
  if (url.origin === pageOrigin || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  const kind = INITIATOR_LABELS[entry.initiatorType] ?? 'Request';
  const declared =
    entry.initiatorType === 'script'
      ? matchUrl(manifest.scripts, url)
      : entry.initiatorType === 'iframe'
        ? matchUrl(manifest.iframes, url)
        : (matchUrl(manifest.endpoints, url) ?? matchUrl(manifest.scripts, url) ?? matchUrl(manifest.iframes, url));
  const key = `request|${url.origin}${url.pathname}`;
  const subject = `${kind} ${shortUrl(url)}`;
  if (declared === undefined) {
    return { key, tone: 'blocked', verdict: 'Undeclared', subject, detail: 'Sent to a third party the registry does not declare.' };
  }
  const lacking = missing(declared, isAccepted);
  if (lacking.length > 0) {
    return { key, tone: 'blocked', verdict: 'No consent', subject, detail: `Sent although ${needs(declared, titles)} is not accepted.`, artefact: declared.id };
  }
  return {
    key,
    tone: 'ok',
    verdict: 'Sent',
    subject,
    detail: declared.categories.length > 0 ? `You accepted ${needs(declared, titles)}.` : 'Declared, needs no consent.',
    artefact: declared.id,
  };
}

/** A cookie or localStorage key that is present right now. */
export function describeStored(
  area: 'cookie' | 'localStorage',
  name: string,
  manifest: Manifest,
  isAccepted: IsAccepted,
  titles: CategoryTitles = {},
): Line {
  const declared = matchName(area === 'cookie' ? manifest.cookies : manifest.localStorage, name);
  const key = `${area}|${name}`;
  const subject = area === 'cookie' ? `Cookie ${name}` : `localStorage ${name}`;
  if (declared === undefined) {
    return { key, tone: 'blocked', verdict: 'Undeclared', subject, detail: 'Present, but the registry does not declare it.' };
  }
  const lacking = missing(declared, isAccepted);
  if (lacking.length > 0) {
    return { key, tone: 'blocked', verdict: 'No consent', subject, detail: `Present although ${needs(declared, titles)} is not accepted.`, artefact: declared.id };
  }
  return {
    key,
    tone: 'ok',
    verdict: 'Stored',
    subject,
    detail: declared.categories.length > 0 ? `You accepted ${needs(declared, titles)}.` : 'Essential: needs no consent.',
    artefact: declared.id,
  };
}

/** One record of the inline guard (`window.__ck_observed`), as `@consent-kit/guard` writes it. */
export interface GuardObservation {
  kind: string;
  key: string;
  artefact: string | null;
  reason: string;
  outcome: string;
  missing: string[];
  error?: string;
}

const GUARD_KINDS: Record<string, string> = {
  cookie: 'Cookie',
  localStorage: 'localStorage',
  sessionStorage: 'sessionStorage',
  indexedDB: 'IndexedDB',
  script: 'Script',
  iframe: 'Embedded page',
};

function guardSubject(kind: string, key: string): string {
  const label = GUARD_KINDS[kind] ?? kind;
  if (kind === 'script' || kind === 'iframe') {
    try {
      return `${label} ${shortUrl(new URL(key))}`;
    } catch {
      // not a URL: shown as written
    }
  }
  return `${label} ${key}`;
}

/**
 * What the guard decided. Returns null for decisions that are not worth a line: the
 * site's own files, deletions, network observations (the requests panel shows those)
 * and allowed writes that need no consent.
 */
export function describeGuard(observation: GuardObservation, manifest: Manifest, titles: CategoryTitles = {}): Line | null {
  const { kind, key, reason, outcome } = observation;
  if (reason === 'first-party' || reason === 'deletion' || kind === 'network') return null;
  const artefact = observation.artefact ?? undefined;
  const subject = guardSubject(kind, key);
  const lineKey = `guard|${kind}|${key}|${reason}|${outcome}`;
  const categories = observation.missing.map((category) => `“${titleOf(titles, category)}”`).join(' and ');
  if (reason === 'unconsented') {
    return { key: lineKey, tone: 'blocked', verdict: 'Blocked', subject, detail: `The guard stopped it: ${categories} is not accepted.`, ...(artefact ? { artefact } : {}) };
  }
  if (reason === 'undeclared') {
    if (outcome === 'allowed') {
      return {
        key: lineKey,
        tone: 'recorded',
        verdict: 'Recorded',
        subject,
        detail: 'Not in the registry. The guard runs in record mode here, so it noted it and let the policy decide.',
      };
    }
    return { key: lineKey, tone: 'blocked', verdict: 'Blocked', subject, detail: 'Not in the registry: the guard stopped it.' };
  }
  if (reason === 'internal-error') {
    return { key: lineKey, tone: 'blocked', verdict: 'Blocked', subject, detail: `The guard failed closed: ${observation.error ?? 'internal error'}.` };
  }
  if (reason === 'ok') {
    const entry = artefact === undefined ? undefined : findArtefact(manifest, artefact);
    if (entry === undefined || entry.categories.length === 0) return null;
    return { key: lineKey, tone: 'ok', verdict: 'Allowed', subject, detail: `The guard let it through: you accepted ${needs(entry, titles)}.`, artefact: entry.id };
  }
  return null;
}

function findArtefact(manifest: Manifest, id: string): ManifestEntry | undefined {
  for (const list of [manifest.cookies, manifest.localStorage, manifest.sessionStorage, manifest.scripts, manifest.iframes, manifest.endpoints]) {
    const entry = list.find((candidate) => candidate.id === id);
    if (entry !== undefined) return entry;
  }
  return undefined;
}

/** A `securitypolicyviolation` event of the page's Content-Security-Policy. */
export function describeViolation(event: { blockedURI: string; effectiveDirective: string }): Line {
  const directive = event.effectiveDirective;
  let subject = event.blockedURI;
  try {
    subject = shortUrl(new URL(event.blockedURI));
  } catch {
    // "inline", "eval" and the like are not URLs
  }
  const what = directive.startsWith('script') ? 'Script' : directive.startsWith('frame') ? 'Embedded page' : directive.startsWith('connect') ? 'Request' : 'Load';
  return {
    key: `csp|${directive}|${event.blockedURI}`,
    tone: 'blocked',
    verdict: 'Blocked',
    subject: `${what} ${subject}`,
    detail: `The Content-Security-Policy refused it (${directive}): the registry does not declare this origin.`,
  };
}

/** One line per consent category, in the order given. */
export function describeConsent(categories: readonly { id: string; title: string; readOnly: boolean }[], decided: boolean, isAccepted: IsAccepted): Line[] {
  return categories.map(({ id, title, readOnly }) => {
    if (readOnly) return { key: `consent|${id}`, tone: 'ok', verdict: 'Always on', subject: title, detail: 'Essential: needs no consent.' };
    if (isAccepted(id)) return { key: `consent|${id}`, tone: 'ok', verdict: 'Accepted', subject: title, detail: 'You agreed: it may run.' };
    return {
      key: `consent|${id}`,
      tone: 'blocked',
      verdict: decided ? 'Rejected' : 'Not yet',
      subject: title,
      detail: decided ? 'You said no: it does not run.' : 'No decision yet, so it does not run.',
    };
  });
}

/** The cookie names in a `document.cookie` string. */
export function cookieNames(cookieString: string): string[] {
  const names = new Set<string>();
  for (const part of cookieString.split(';')) {
    const eq = part.indexOf('=');
    const name = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (name !== '') names.add(name);
  }
  return [...names].sort();
}
