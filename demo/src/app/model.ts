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

/**
 * ok: declared and allowed, or active because you agreed (green).
 * problem: a real problem, and only that (red): something the registry does not declare, or
 *   something that ran or tried to run against your choice.
 * off: you said no, so it does not run (neutral).
 * pending: no decision yet, so it does not run (neutral).
 */
export type Tone = 'ok' | 'problem' | 'off' | 'pending';

/** Why a problem line is a problem. */
export type Finding = 'undeclared' | 'unconsented';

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
  /** Set on problem lines: the registry does not declare it, or it lacks consent. */
  finding?: Finding;
  /** The host it went to or came from, when it is a URL. */
  host?: string;
  /** The full URL, without its query, when it is one; the subject shows a short form. */
  url?: string;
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

/** Host and the first path segment: "tracker.example/collect.js", "cdn.example/beacon.min.js/…". */
export function shortUrl(url: URL): string {
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  const first = segments[0];
  if (first === undefined) return url.host;
  const shown = first.length > 24 ? `${first.slice(0, 20)}…` : first;
  return `${url.host}/${shown}${segments.length > 1 ? '/…' : ''}`;
}

function fullUrl(url: URL): string {
  return url.origin + url.pathname;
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
    return { key, tone: 'problem', verdict: 'Undeclared', subject, detail: 'Requested from a third party the registry does not declare.', finding: 'undeclared', host: url.host, url: fullUrl(url) };
  }
  const lacking = missing(declared, isAccepted);
  if (lacking.length > 0) {
    return {
      key,
      tone: 'problem',
      verdict: 'No consent',
      subject,
      detail: `Sent although ${needs(declared, titles)} is not accepted.`,
      artefact: declared.id,
      finding: 'unconsented',
      host: url.host,
      url: fullUrl(url),
    };
  }
  return {
    key,
    tone: 'ok',
    verdict: 'Sent',
    subject,
    detail: declared.categories.length > 0 ? `You accepted ${needs(declared, titles)}.` : 'Declared, needs no consent.',
    artefact: declared.id,
    host: url.host,
    url: fullUrl(url),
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
    return { key, tone: 'problem', verdict: 'Undeclared', subject, detail: 'Present, but the registry does not declare it.', finding: 'undeclared' };
  }
  const lacking = missing(declared, isAccepted);
  if (lacking.length > 0) {
    return {
      key,
      tone: 'problem',
      verdict: 'No consent',
      subject,
      detail: `Present although ${needs(declared, titles)} is not accepted.`,
      artefact: declared.id,
      finding: 'unconsented',
    };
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

function hostOf(value: string): string | undefined {
  try {
    return new URL(value).host || undefined;
  } catch {
    return undefined;
  }
}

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
  const host = kind === 'script' || kind === 'iframe' ? hostOf(key) : undefined;
  const where = host === undefined ? {} : { host, url: fullUrl(new URL(key)) };
  if (reason === 'unconsented') {
    return {
      key: lineKey,
      tone: 'problem',
      verdict: 'Blocked',
      subject,
      detail: `The guard stopped it: ${categories} is not accepted.`,
      finding: 'unconsented',
      ...(artefact ? { artefact } : {}),
      ...where,
    };
  }
  if (reason === 'undeclared') {
    if (outcome === 'allowed') {
      return {
        key: lineKey,
        tone: 'problem',
        verdict: 'Recorded',
        subject,
        detail: 'Not in the registry. The guard runs in record mode here, so it noted it and let the policy decide.',
        finding: 'undeclared',
        ...where,
      };
    }
    return { key: lineKey, tone: 'problem', verdict: 'Blocked', subject, detail: 'Not in the registry: the guard stopped it.', finding: 'undeclared', ...where };
  }
  if (reason === 'internal-error') {
    return { key: lineKey, tone: 'problem', verdict: 'Blocked', subject, detail: `The guard failed closed: ${observation.error ?? 'internal error'}.`, ...where };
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
  let host: string | undefined;
  let full: string | undefined;
  try {
    const url = new URL(event.blockedURI);
    subject = shortUrl(url);
    host = url.host || undefined;
    full = fullUrl(url);
  } catch {
    // "inline", "eval" and the like are not URLs
  }
  const what = directive.startsWith('script') ? 'Script' : directive.startsWith('frame') ? 'Embedded page' : directive.startsWith('connect') ? 'Request' : 'Load';
  return {
    key: `csp|${directive}|${event.blockedURI}`,
    tone: 'problem',
    verdict: 'Blocked',
    subject: `${what} ${subject}`,
    detail: `The Content-Security-Policy refused it (${directive}): the registry does not declare this origin.`,
    finding: 'undeclared',
    ...(host === undefined ? {} : { host }),
    ...(full === undefined ? {} : { url: full }),
  };
}

/** One line per consent category, in the order given. */
export function describeConsent(categories: readonly { id: string; title: string; readOnly: boolean }[], decided: boolean, isAccepted: IsAccepted): Line[] {
  return categories.map(({ id, title, readOnly }) => {
    if (readOnly) return { key: `consent|${id}`, tone: 'ok', verdict: 'Always on', subject: title, detail: 'Essential: needs no consent.' };
    if (isAccepted(id)) return { key: `consent|${id}`, tone: 'ok', verdict: 'Allowed', subject: title, detail: 'You agreed: it may run.' };
    if (decided) return { key: `consent|${id}`, tone: 'off', verdict: 'Off — you said no', subject: title, detail: 'You said no: it does not run.' };
    return { key: `consent|${id}`, tone: 'pending', verdict: 'No decision yet', subject: title, detail: 'No decision yet, so it does not run.' };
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

// --- the guided path ---------------------------------------------------------------------

/** The three steps of the bar above the demo, in order. */
export const STEPS = ['reject', 'allow', 'mistake'] as const;
export type StepId = (typeof STEPS)[number];
export type StepState = 'done' | 'current' | 'todo';

/**
 * The script step 3 loads on purpose, from a host the registry does not declare. Step 3 is
 * done when this URL is caught, and only then: anything else undeclared is environmental.
 */
export const MISTAKE_SCRIPT_URL = 'https://tracker.example/collect.js';

export interface GuideInput {
  /** True once the visitor has made a choice, in the banner or with a step. */
  decided: boolean;
  isAccepted: IsAccepted;
  /** The category step 2 allows. */
  category: string;
  /** Every line the inspector shows outside its consent panel: requests, storage, guard and policy. */
  lines: readonly Line[];
  manifest: Manifest;
  titles?: CategoryTitles;
  /** Display names of the services (processors), by the id the manifest gives. */
  services?: Readonly<Record<string, string>>;
  /** The URL of step 3's deliberate mistake; MISTAKE_SCRIPT_URL by default. */
  mistakeUrl?: string;
}

export interface GuideSummary {
  /** Colour of the result line: the same tones as the inspector's lines. */
  tone: Tone;
  /** The one-line result of the guided path, without the "Result:" label. */
  text: string;
  steps: Record<StepId, StepState>;
  /**
   * Problems the visitor did not cause with step 3 (an analytics snippet a CDN injected, a
   * browser extension): reported beside the result, never in it, and they complete no step.
   */
  environment: string | null;
}
// What the visitor sees of an artefact, by the manifest list that declares it; also the order they are named in.
const ARTEFACT_NOUNS: [keyof Manifest, string][] = [
  ['scripts', 'script'],
  ['cookies', 'cookie'],
  ['localStorage', 'storage key'],
  ['sessionStorage', 'storage key'],
  ['endpoints', 'beacon'],
  ['iframes', 'player'],
];

function declaredBy(manifest: Manifest, id: string): { entry: ManifestEntry; noun: string; rank: number } | undefined {
  for (const [rank, [list, noun]] of ARTEFACT_NOUNS.entries()) {
    const entry = manifest[list].find((candidate) => candidate.id === id);
    if (entry !== undefined) return { entry, noun, rank };
  }
  return undefined;
}

/** "a", "a and b", "a, b and c". */
function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The hosts of the third parties the registry declares behind a consent category. */
export function consentHosts(manifest: Manifest): string[] {
  const hosts = new Set<string>();
  for (const entry of [...manifest.scripts, ...manifest.iframes, ...manifest.endpoints]) {
    if (entry.categories.length === 0 || entry.name === undefined) continue;
    const host = hostOf(entry.name);
    if (host !== undefined) hosts.add(host);
  }
  return [...hosts];
}

/** "Cookie visits" → "cookie visits"; a host → "a request to host". */
function mention(line: Line): string {
  if (line.host !== undefined) return `a request to ${line.host}`;
  return line.subject.charAt(0).toLowerCase() + line.subject.slice(1);
}

/**
 * The result line of the guided path, the state of its steps and any environmental finding,
 * from what the inspector shows: it reads what actually happened, not what was clicked.
 *
 * Step 1 is done once there is a decision, step 2 once the step's category is accepted, and
 * step 3 once the deliberate mistake (the request to `mistakeUrl`) was caught. The current
 * step is the first one not done. The result follows that progression only.
 *
 * Anything else undeclared, and, before step 3, anything against the visitor's choice, the
 * demo did not do: it goes to `environment`, so it neither completes a step nor replaces the
 * result. The inspector still shows it in red.
 */
export function summarizeGuide(input: GuideInput): GuideSummary {
  const { decided, isAccepted, category, lines, manifest, titles = {}, services = {}, mistakeUrl = MISTAKE_SCRIPT_URL } = input;

  const isMistake = (line: Line): boolean => line.finding === 'undeclared' && line.url === mistakeUrl;
  const mistakeMade = lines.some(isMistake);
  const done: Record<StepId, boolean> = {
    reject: decided,
    allow: decided && isAccepted(category),
    mistake: mistakeMade,
  };
  const current = STEPS.find((step) => !done[step]);
  const steps = Object.fromEntries(STEPS.map((step) => [step, done[step] ? 'done' : step === current ? 'current' : 'todo'])) as Record<StepId, StepState>;

  // Step 3 also writes the stats cookie and key behind the banner's back: once it ran, what
  // lacks consent is its doing. Before, it is not the demo's.
  const unconsented = lines.filter((line) => line.finding === 'unconsented');
  const foreign = lines.filter((line) => (line.finding === 'undeclared' && !isMistake(line)) || (line.finding === 'unconsented' && !mistakeMade));
  const mentions = [...new Set(foreign.map(mention))];
  const environment =
    mentions.length === 0
      ? null
      : `Also seen: ${listOf(mentions)} that this demo didn't make (added by the network or a browser extension). The guard still flags ${mentions.length === 1 ? 'it' : 'them'} — see the inspector.`;

  const result = (tone: Tone, text: string): GuideSummary => ({ tone, text, steps, environment });
  const vendors = listOf(consentHosts(manifest)) || 'a third party';

  if (mistakeMade) {
    const host = lines.find(isMistake)?.host ?? mistakeUrl;
    const also = unconsented.length > 0 ? ' It also stopped what you did not agree to.' : '';
    return result('problem', `The guard caught a request to ${host}, which the registry doesn't declare. This is what consent-kit flags in an audit, as undeclared drift.${also}`);
  }

  const optional = [...new Set(Object.values(manifest).flatMap((entries: ManifestEntry[]) => entries.flatMap((entry) => entry.categories)))];
  const accepted = optional.filter((id) => isAccepted(id));
  if (decided && accepted.length > 0) {
    const allowed = `${listOf(accepted.map((id) => `“${titleOf(titles, id)}”`))} allowed`;
    // Lines that are active because of a consent, grouped by service.
    const byService = new Map<string, Map<string, number>>();
    for (const line of lines) {
      if (line.tone !== 'ok' || line.artefact === undefined) continue;
      const found = declaredBy(manifest, line.artefact);
      if (found === undefined || found.entry.categories.length === 0) continue;
      const service = found.entry.service === undefined ? '' : (services[found.entry.service] ?? found.entry.service);
      const nouns = byService.get(service) ?? new Map<string, number>();
      nouns.set(found.noun, found.rank);
      byService.set(service, nouns);
    }
    if (byService.size === 0) return result('ok', `${allowed}. Nothing has loaded yet.`);
    const parts = [...byService].map(([service, nouns]) => {
      const named = listOf([...nouns].sort((a, b) => a[1] - b[1]).map(([noun]) => noun));
      return service === '' ? named : `${service} ${named}`;
    });
    return result('ok', `${allowed}: the declared ${listOf(parts)} appeared, each matched to its registry entry.`);
  }
  if (decided) return result('off', `Optional features stay off. Nothing was sent to ${vendors}.`);
  return result('pending', `No decision yet, so optional features wait and nothing is sent to ${vendors}.`);
}
