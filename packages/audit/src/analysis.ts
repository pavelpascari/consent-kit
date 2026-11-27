/** Pure logic: observations in, findings out. Nothing here touches a browser. */
import type { CookieArtefact, Registry } from '@consent-kit/schema';
import { classify, declaredArtefacts, isUrlKind, type Declared } from './matching.ts';
import type { Coverage, Finding, GuardStatus, Observation, ObservedKind, PolicyViolation, Tolerances } from './types.ts';

export const DEFAULT_TOLERANCES: Tolerances = { size: 0.25, contrast: 0.25, expiry: 0.01 };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Chromium caps every cookie's lifetime at 400 days, so a longer declaration can never be observed. */
const BROWSER_MAX_COOKIE_DAYS = 400;

const KIND_LABEL: Record<ObservedKind, string> = {
  cookie: 'cookie',
  localStorage: 'localStorage key',
  sessionStorage: 'sessionStorage key',
  indexedDB: 'IndexedDB database',
  script: 'script',
  iframe: 'iframe',
  request: 'request to',
};

export function describe(kind: ObservedKind, key: string): string {
  return isUrlKind(kind) ? `${KIND_LABEL[kind]} ${key}` : `${KIND_LABEL[kind]} "${key}"`;
}

function seen(observation: Observation): string {
  const verb =
    observation.source === 'request'
      ? observation.blockedBy === 'csp'
        ? 'was attempted (and blocked by the Content-Security-Policy)'
        : 'was requested'
      : observation.source === 'write'
        ? 'was written'
        : 'was present';
  return `${verb} ${observation.phase} on ${observation.page}`;
}

/** Keeps the first finding per (code, kind, key). */
function dedupe(findings: Finding[]): Finding[] {
  const keys = new Set<string>();
  return findings.filter((finding) => {
    const id = `${finding.code}|${finding.kind ?? ''}|${finding.key ?? ''}|${finding.artefact ?? ''}`;
    if (keys.has(id)) return false;
    keys.add(id);
    return true;
  });
}

/**
 * "Wrong purpose" (spec 6b): a declared artefact observed while a consent
 * category it needs was not granted. Requests the CSP blocked never left the
 * browser and are not counted.
 */
export function wrongPurpose(declared: Declared, observations: readonly Observation[]): Finding[] {
  const findings: Finding[] = [];
  for (const observation of observations) {
    if (observation.blockedBy) continue;
    const verdict = classify(declared, observation.kind, observation.key, observation.granted);
    if (verdict.status !== 'declared' || verdict.missing.length === 0) continue;
    findings.push({
      severity: 'error',
      code: 'wrong-purpose',
      message:
        `${describe(observation.kind, observation.key)} (artefact "${verdict.entry.id}") ${seen(observation)}; ` +
        `it needs consent to: ${verdict.missing.join(', ')}.`,
      artefact: verdict.entry.id,
      kind: observation.kind,
      key: observation.key,
      page: observation.page,
      phase: observation.phase,
      category: verdict.missing[0],
    });
  }
  return dedupe(findings);
}

/** Observed but not in the registry: every such cookie, storage key and third-party URL, with an entry to paste. */
export function undeclared(declared: Declared, observations: readonly Observation[]): Finding[] {
  const findings: Finding[] = [];
  // A cookie is often first seen as a write, which carries no attributes: the entry is written from the cookie jar's view.
  const inJar = new Map<string, Observation>();
  for (const observation of observations) {
    if (observation.kind === 'cookie' && observation.cookie && !inJar.has(observation.key)) inJar.set(observation.key, observation);
  }
  for (const observation of observations) {
    if (classify(declared, observation.kind, observation.key, observation.granted).status !== 'undeclared') continue;
    const detailed = observation.kind === 'cookie' ? (inJar.get(observation.key) ?? observation) : observation;
    const registryEntry = suggestEntry(detailed, declared.siteOrigin);
    findings.push({
      severity: 'error',
      code: 'undeclared',
      message:
        `${describe(observation.kind, observation.key)} is not declared in the registry; it ${seen(observation)}. ` +
        `Remove it, or add to privacy.registry.yaml:\n${registryEntry}`,
      kind: observation.kind,
      key: observation.key,
      page: observation.page,
      phase: observation.phase,
      registryEntry,
    });
  }
  return dedupe(findings);
}

/** Ids of the declared artefacts these observations exercised. A request the CSP blocked exercises nothing. */
export function exercisedIds(declared: Declared, observations: readonly Observation[]): Set<string> {
  const ids = new Set<string>();
  for (const observation of observations) {
    if (observation.blockedBy) continue;
    const verdict = classify(declared, observation.kind, observation.key, observation.granted);
    if (verdict.status === 'declared') for (const id of verdict.exercised) ids.add(id);
  }
  return ids;
}

function slug(key: string, fallback: string): string {
  const cleaned = key
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  const id = /^[a-z]/.test(cleaned) ? cleaned : cleaned ? `x-${cleaned}` : fallback;
  return id.slice(0, 60);
}

function hostOf(origin: string): string {
  return new URL(origin).hostname;
}

function normaliseDomain(domain: string): string {
  return domain.replace(/^\./, '').toLowerCase();
}

function observedDuration(observation: Observation): string {
  const cookie = observation.cookie;
  if (!cookie || cookie.expires < 0) return 'session';
  const days = Math.max(1, Math.round((cookie.expires * 1000 - cookie.firstSeen) / DAY_MS));
  return `${days}d`;
}

/**
 * A ready-to-paste artefact entry for something undeclared. What only a person
 * can know (the purpose, the processor) is left as TODO.
 */
export function suggestEntry(observation: Observation, siteOrigin: string): string {
  const q = JSON.stringify;
  const { kind, key } = observation;
  const lines: string[] = [];
  if (kind === 'cookie') {
    lines.push(`- id: ${slug(key, 'cookie')}`, '  kind: cookie', `  name: ${q(key)}`, `  duration: ${observedDuration(observation)}`);
    const domain = observation.cookie ? normaliseDomain(observation.cookie.domain) : hostOf(siteOrigin);
    if (domain !== hostOf(siteOrigin)) lines.push(`  domain: ${domain}`, '  processor: TODO');
    if (observation.cookie) lines.push(`  sameSite: ${observation.cookie.sameSite}`);
    lines.push('  purposes: [TODO]');
  } else if (isUrlKind(kind)) {
    const url = new URL(key);
    const sameOrigin = url.origin === siteOrigin;
    const location = sameOrigin ? url.pathname : kind === 'iframe' ? url.origin : url.origin + url.pathname;
    const registryKind = kind === 'request' ? (REGISTRY_KIND_OF_RESOURCE[observation.resourceType ?? ''] ?? 'endpoint') : kind;
    lines.push(`- id: ${slug(url.host + url.pathname, registryKind)}`, `  kind: ${registryKind}`);
    lines.push(`  ${registryKind === 'pixel' || registryKind === 'endpoint' ? 'url' : 'src'}: ${q(location)}`);
    if (!sameOrigin) lines.push('  processor: TODO');
    lines.push('  purposes: [TODO]');
  } else {
    const area = kind === 'localStorage' ? 'local' : kind === 'sessionStorage' ? 'session' : 'indexeddb';
    lines.push(`- id: ${slug(key, 'storage')}`, '  kind: storage', `  area: ${area}`, `  key: ${q(key)}`, '  purposes: [TODO]');
  }
  return lines.join('\n');
}

/** Playwright's resource type of a request to the artefact kind that declares it. Anything else is an endpoint. */
const REGISTRY_KIND_OF_RESOURCE: Record<string, 'pixel' | 'stylesheet' | 'font' | 'media'> = {
  image: 'pixel',
  stylesheet: 'stylesheet',
  font: 'font',
  media: 'media',
};

const VIOLATION_WHAT: Record<string, string> = {
  'style-src-attr': 'a style="…" attribute',
  'style-src-elem': 'an inline <style> element',
  'script-src-attr': 'an inline event handler (onclick="…" and the like)',
  'script-src-elem': 'an inline <script> element',
};

/**
 * What the page's own markup and code did that its Content-Security-Policy refused, other
 * than requests (those are observations, and undeclared ones are check 6's). One finding
 * per page, directive and blocked thing.
 *
 * An inline script refused on a page whose guard is in the HTML but did not install is the
 * guard itself; "runtime guard installed" owns and explains that, so it is not repeated here.
 */
export function policyViolationFindings(violations: readonly PolicyViolation[], guard: readonly GuardStatus[]): Finding[] {
  const guardRefused = new Set(guard.filter((status) => status.present && !status.installed).map((status) => status.page));
  const findings: Finding[] = [];
  for (const violation of violations) {
    if (violation.blocked === 'inline' && violation.directive.startsWith('script-src') && guardRefused.has(violation.page)) continue;
    const what =
      violation.blocked === 'inline'
        ? (VIOLATION_WHAT[violation.directive] ?? 'inline code')
        : violation.blocked === 'eval' || violation.blocked === 'wasm-eval'
          ? 'eval() or code built from a string'
          : `a ${violation.blocked}: resource`;
    findings.push({
      severity: 'error',
      code: 'csp-violation',
      message:
        `the Content-Security-Policy of ${violation.page} refused ${what} (${violation.directive}), ${violation.phase}. ` +
        `Something on the page does not work as built. Move it into a file served by the site, allow an inline <script> or <style> by its hash, ` +
        `or, if a third-party widget cannot be changed, loosen that one directive under "csp.allow" in privacy.registry.yaml with the reason.`,
      key: `${violation.directive} ${violation.blocked}`,
      page: violation.page,
      phase: violation.phase,
    });
  }
  return dedupeBy(findings, (finding) => `${finding.page}|${finding.key}`).sort((a, b) => {
    const order = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
    return order(a.page ?? '', b.page ?? '') || order(a.key ?? '', b.key ?? '');
  });
}

function dedupeBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(key(item)) && seen.add(key(item)));
}

function days(ms: number): string {
  // One decimal, without a trailing ".0".
  return `${Number((ms / DAY_MS).toFixed(1))} days`;
}

/**
 * "Attribute drift" (spec 6b): a declared cookie whose observed expiry, domain
 * or SameSite differs from its declaration.
 *
 *  - Expiry: lifetime is measured from the moment the audit first saw the
 *    cookie. It may differ from the declared duration by `tolerances.expiry`
 *    of that duration (default 1%), and always by one hour. Declarations above
 *    400 days are compared against 400, the browser's own cap.
 *  - Domain: must equal the declared `domain`, or the audited host when none is
 *    declared (a leading dot is ignored).
 *  - SameSite: compared only when declared.
 */
export function attributeDrift(
  registry: Registry,
  declared: Declared,
  observations: readonly Observation[],
  tolerances: Tolerances = DEFAULT_TOLERANCES,
): Finding[] {
  const cookies = new Map<string, CookieArtefact>();
  for (const artefact of registry.artefacts) if (artefact.kind === 'cookie') cookies.set(artefact.id, artefact);
  const siteHost = hostOf(declared.siteOrigin);
  const findings: Finding[] = [];

  for (const observation of observations) {
    const observed = observation.cookie;
    if (observation.kind !== 'cookie' || !observed) continue;
    const verdict = classify(declared, 'cookie', observation.key, observation.granted);
    if (verdict.status !== 'declared') continue;
    const artefact = cookies.get(verdict.entry.id);
    if (!artefact) continue;

    const drift = (attribute: string, detail: string) =>
      findings.push({
        severity: 'error',
        code: 'attribute-drift',
        message: `cookie "${observation.key}" (artefact "${artefact.id}"): ${detail}. Seen ${observation.phase} on ${observation.page}.`,
        artefact: artefact.id,
        kind: 'cookie',
        // Deduplicated per cookie and attribute.
        key: `${observation.key} ${attribute}`,
        page: observation.page,
        phase: observation.phase,
      });

    const persistent = observed.expires >= 0;
    if (artefact.duration === 'session') {
      if (persistent) {
        drift('duration', `it is declared as a session cookie but expires in ${days(observed.expires * 1000 - observed.firstSeen)}`);
      }
    } else {
      const declaredDays = Number(/^(\d+)d$/.exec(artefact.duration)?.[1]);
      if (Number.isFinite(declaredDays)) {
        if (!persistent) {
          drift('duration', `it is declared to last ${declaredDays} days but is a session cookie`);
        } else {
          const expected = Math.min(declaredDays, BROWSER_MAX_COOKIE_DAYS) * DAY_MS;
          const actual = observed.expires * 1000 - observed.firstSeen;
          const allowed = Math.max(HOUR_MS, expected * tolerances.expiry);
          if (Math.abs(actual - expected) > allowed) {
            drift(
              'duration',
              `it expires in ${days(actual)}, ${actual > expected ? 'longer' : 'shorter'} than the declared ${declaredDays} days`,
            );
          }
        }
      }
    }

    const expectedDomain = normaliseDomain(artefact.domain ?? siteHost);
    if (normaliseDomain(observed.domain) !== expectedDomain) {
      drift(
        'domain',
        `its domain is "${observed.domain}", but ${artefact.domain !== undefined ? `"${artefact.domain}" is declared` : `no domain is declared, which means the site's host "${siteHost}"`}`,
      );
    }
    if (artefact.sameSite !== undefined && artefact.sameSite !== observed.sameSite) {
      drift('sameSite', `its SameSite is ${observed.sameSite}, but ${artefact.sameSite} is declared`);
    }
  }
  return dedupe(findings);
}

/** "Unexercised" (spec 6b): declared in the registry, never observed. A warning, or an error with `strict`. */
export function unexercised(declared: Declared, exercised: ReadonlySet<string>, strict: boolean): Finding[] {
  return declaredArtefacts(declared)
    .filter((artefact) => declared.registryIds.has(artefact.id) && !exercised.has(artefact.id))
    .map((artefact) => ({
      severity: strict ? ('error' as const) : ('warning' as const),
      code: 'unexercised' as const,
      message:
        `${describe(artefact.kind, artefact.label)} (artefact "${artefact.id}") is declared but was never observed. ` +
        `Either no audited page or interaction uses it (add the page, or an "exercise" step), or the declaration is stale.`,
      artefact: artefact.id,
      kind: artefact.kind,
      key: artefact.label,
    }));
}

/**
 * The safety net for a mis-inlined guard. The generated Content-Security-Policy
 * allows the inline guard by the SHA-256 hash of `guard.inline.js`, so the hash
 * only matches when that file is the script element's exact text. Change one
 * byte (a formatter, a minifier, a template that trims or adds whitespace) and
 * the browser silently refuses to run it: the site then has no guard, and
 * nothing else fails.
 *
 * A page load is reported when the guard's script is in the HTML (`present`) but
 * did not install (`window.__ck_guard` unset). Whether the browser reported a
 * blocked inline script decides only the explanation. A page without any guard
 * script is not reported: the guard is optional. One finding per page.
 */
export function guardNotInstalled(statuses: readonly GuardStatus[]): Finding[] {
  const findings: Finding[] = [];
  const pages = new Set<string>();
  for (const status of statuses) {
    if (!status.present || status.installed || pages.has(status.page)) continue;
    pages.add(status.page);
    const why = status.inlineScriptBlocked
      ? `the browser refused to run it, because its text does not match the 'sha256-...' hash in the page's Content-Security-Policy`
      : `window.__ck_guard is not set and no Content-Security-Policy violation was seen, so the script was most likely altered or cut short and fails to run`;
    findings.push({
      severity: 'error',
      code: 'guard-not-installed',
      message:
        `the inline consent-kit guard is in the HTML of ${status.page} but did not install: ${why}. ` +
        `This page runs with no runtime guard. The guard must be inlined byte-for-byte: the content of the <script> element has to be ` +
        `exactly the generated guard.inline.js, including its trailing newline, with no added whitespace, re-indentation or minification. ` +
        `Run "consent-kit build" again and inline the file verbatim (or serve a CSP whose hash matches what you inline).`,
      page: status.page,
      phase: status.phase,
    });
  }
  return findings.sort((a, b) => ((a.page ?? '') < (b.page ?? '') ? -1 : (a.page ?? '') > (b.page ?? '') ? 1 : 0));
}

/** The 6b classification over every observation of the run. */
export function coverageOf(
  registry: Registry,
  declared: Declared,
  observations: readonly Observation[],
  options: { strict: boolean; tolerances: Tolerances },
): Coverage {
  const exercised = exercisedIds(declared, observations);
  return {
    exercised: [...exercised].sort(),
    unexercised: unexercised(declared, exercised, options.strict).map((finding) => finding.artefact as string),
    undeclared: undeclared(declared, observations),
    wrongPurpose: wrongPurpose(declared, observations),
    attributeDrift: attributeDrift(registry, declared, observations, options.tolerances),
  };
}
