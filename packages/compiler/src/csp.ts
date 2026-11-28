import type { Artefact, Registry } from '@consent-kit/schema';
import { compareStrings, originOf } from './internal.ts';
import { receiptOrigin } from './receipts.ts';

/** The fetch directives the policy spells out, in header order. */
export const CSP_FETCH_DIRECTIVES = [
  'script-src',
  'style-src',
  'font-src',
  'img-src',
  'connect-src',
  'frame-src',
  'media-src',
  'worker-src',
  'manifest-src',
] as const;

export type CspFetchDirective = (typeof CSP_FETCH_DIRECTIVES)[number];

export type CspDirective =
  | 'default-src'
  | CspFetchDirective
  | 'object-src'
  | 'base-uri'
  | 'form-action'
  | 'frame-ancestors'
  | 'upgrade-insecure-requests'
  | 'report-uri'
  | 'report-to';

export interface ContentSecurityPolicyOptions {
  /**
   * Adds `'nonce-<placeholder>'` to `script-src`, for the server or adapter to
   * replace per response (e.g. "{{CSP_NONCE}}"). Letters, digits and `{}_-.` only.
   */
  noncePlaceholder?: string;
  /**
   * Base64 SHA-256 digests of inline scripts to allow in `script-src`, e.g. the
   * inline guard. Each must be the digest of the script element's exact text.
   */
  inlineScriptHashes?: string[];
  /**
   * Base64 SHA-256 digests of inline `<style>` elements to allow in `style-src`.
   * (Hashes do not cover `style="…"` attributes; nothing consent-kit generates uses those.)
   */
  inlineStyleHashes?: string[];
}

/** One way in which the policy is weaker than the strict default, and why. */
export interface CspDeviation {
  /** The directive concerned, or "policy" for report-only. */
  directive: string;
  /**
   * `sources-added`: the registry's `csp.allow` added sources. `report-only`: the policy is
   * not enforced. `directive-omitted`: a hardening directive was left out.
   */
  kind: 'sources-added' | 'report-only' | 'directive-omitted';
  /** For `sources-added`. */
  sources?: string[];
  reason: string;
  /** `registry`: written in the `csp` section. `automatic`: decided by the compiler from other declarations. */
  origin: 'registry' | 'automatic';
}

export interface ContentSecurityPolicy {
  /** `strict`: exactly the default. `loosened`: see `deviations`. */
  level: 'strict' | 'loosened';
  /** Every deviation from the strict policy. Empty for `strict`. */
  deviations: CspDeviation[];
  /** Directive to its values, in header order. A directive without values (`upgrade-insecure-requests`) has `[]`. */
  directives: Partial<Record<CspDirective, string[]>>;
  /** `Content-Security-Policy`, or `Content-Security-Policy-Report-Only` when the registry asks for report-only. */
  headerName: 'Content-Security-Policy' | 'Content-Security-Policy-Report-Only';
  /** The header value. */
  header: string;
  /**
   * The value for `<meta http-equiv="Content-Security-Policy">`, for hosts that cannot set
   * headers: the same policy without `frame-ancestors`, `report-uri` and `report-to`, which
   * browsers ignore in a meta element. Prefer the header: only it protects against framing.
   * `null` for a report-only policy, which cannot be delivered by meta at all.
   */
  meta: string | null;
  /** Value of the `Reporting-Endpoints` header that defines the `report-to` group, when both `reportUri` and `reportTo` are set. */
  reportingEndpoints?: string;
}

const DIRECTIVE_BY_KIND: Partial<Record<Artefact['kind'], CspFetchDirective>> = {
  script: 'script-src',
  stylesheet: 'style-src',
  font: 'font-src',
  pixel: 'img-src',
  endpoint: 'connect-src',
  iframe: 'frame-src',
  media: 'media-src',
};

function targetOf(artefact: Artefact): string | undefined {
  switch (artefact.kind) {
    case 'cookie':
    case 'storage':
      return undefined;
    case 'pixel':
    case 'endpoint':
      return artefact.url;
    default:
      return artefact.src;
  }
}

/**
 * The strictest Content-Security-Policy the registry allows, loosened only where the
 * registry's `csp` section says so.
 *
 * Strict means:
 *  - `default-src 'none'`: whatever no directive below admits is refused.
 *  - Every fetch directive is spelled out as `'self'` plus the sorted origins of the
 *    artefacts declared for it: `script-src` (scripts), `style-src` (stylesheets),
 *    `font-src` (fonts), `img-src` (pixels), `connect-src` (endpoints and the consent-receipt
 *    endpoint), `frame-src`
 *    (iframes), `media-src` (media), and `worker-src` and `manifest-src`, which no
 *    artefact kind feeds. `'self'` is the deliberate baseline for all of them, including
 *    those with nothing declared: first-party files are never declared in the registry,
 *    so the compiler cannot know which kinds a site serves itself, and `'self'` admits
 *    nothing that the site's own origin does not already control through `script-src`.
 *  - No `'unsafe-inline'`, no `'unsafe-eval'`, no wildcard, no `data:` or `blob:`. Inline
 *    scripts run only by nonce or hash (`options`); inline styles only by hash.
 *  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` (the registry does not
 *    record where a form posts to, so a third-party form target is a `csp.allow` entry),
 *    `frame-ancestors 'none'`, and `upgrade-insecure-requests`.
 *  - `upgrade-insecure-requests` is left out, and reported as an automatic deviation,
 *    when the registry declares an `http:` URL (it would turn that declared load into a
 *    failing https request), or when `csp.upgradeInsecureRequests` is `false`.
 *
 * The policy is the outer boundary (declared vs. undeclared), regardless of consent;
 * per-consent switching is the gates' job. It is origin-level on purpose, unlike the
 * guard manifest, which keeps the declared paths: CSP path matching is unreliable as a
 * boundary (it is ignored after a redirect, and a path source without a trailing slash
 * matches one exact file), and vendors move files within their origin. So a path nothing
 * declares on a declared origin passes the CSP; the guard and the audit report it.
 *
 * Throws on anything that could inject into the header. A validated registry never does.
 */
export function contentSecurityPolicy(registry: Registry, options: ContentSecurityPolicyOptions = {}): ContentSecurityPolicy {
  const config = registry.csp ?? {};
  const origins = new Map<CspFetchDirective, Set<string>>(CSP_FETCH_DIRECTIVES.map((directive) => [directive, new Set<string>()]));
  const insecure: string[] = [];
  for (const artefact of registry.artefacts) {
    const directive = DIRECTIVE_BY_KIND[artefact.kind];
    const target = targetOf(artefact);
    if (directive === undefined || target === undefined) continue;
    const origin = originOf(target);
    if (origin === null) continue;
    origins.get(directive)?.add(origin);
    if (origin.startsWith('http:')) insecure.push(origin);
  }
  // Consent receipts are POSTed from the page, so their endpoint is admitted whether or not an
  // artefact also declares it (the validator requires one for a third party).
  const receiptsTo = receiptOrigin(registry);
  if (receiptsTo !== null) origins.get('connect-src')?.add(receiptsTo);

  const { noncePlaceholder } = options;
  if (noncePlaceholder !== undefined && !/^[A-Za-z0-9{}_.-]+$/.test(noncePlaceholder)) {
    throw new Error(`consent-kit: invalid CSP nonce placeholder "${noncePlaceholder}"`);
  }
  const hashSources = (hashes: readonly string[] | undefined, what: string): string[] => {
    for (const hash of hashes ?? []) {
      if (!/^[A-Za-z0-9+/]{43}=$/.test(hash)) throw new Error(`consent-kit: invalid SHA-256 ${what} hash "${hash}"`);
    }
    return [...(hashes ?? [])].sort(compareStrings).map((hash) => `'sha256-${hash}'`);
  };
  const scriptHashes = hashSources(options.inlineScriptHashes, 'script');
  const styleHashes = hashSources(options.inlineStyleHashes, 'style');

  const directives: Partial<Record<CspDirective, string[]>> = { 'default-src': ["'none'"] };
  for (const directive of CSP_FETCH_DIRECTIVES) {
    const sources = ["'self'"];
    if (directive === 'script-src' && noncePlaceholder !== undefined) sources.push(`'nonce-${noncePlaceholder}'`);
    if (directive === 'script-src') sources.push(...scriptHashes);
    if (directive === 'style-src') sources.push(...styleHashes);
    sources.push(...[...(origins.get(directive) ?? [])].sort(compareStrings));
    directives[directive] = sources;
  }
  directives['object-src'] = ["'none'"];
  directives['base-uri'] = ["'self'"];
  directives['form-action'] = ["'self'"];
  directives['frame-ancestors'] = ["'none'"];

  const deviations: CspDeviation[] = [];
  for (const entry of config.allow ?? []) {
    const current = directives[entry.directive as CspDirective];
    if (current === undefined || entry.directive === 'upgrade-insecure-requests' || entry.directive === 'report-uri' || entry.directive === 'report-to') {
      throw new Error(`consent-kit: csp.allow names "${entry.directive}", which is not a directive that can be loosened`);
    }
    for (const source of entry.sources) {
      if (/[\s;,]/.test(source) || source === '') throw new Error(`consent-kit: csp.allow source ${JSON.stringify(source)} is not a CSP source expression`);
    }
    // 'none' cannot stand next to another source: the first loosening replaces it.
    const kept = current.filter((source) => source !== "'none'");
    const added = entry.sources.filter((source) => !kept.includes(source));
    directives[entry.directive as CspDirective] = [...kept, ...added];
    deviations.push({ directive: entry.directive, kind: 'sources-added', sources: [...entry.sources], reason: entry.reason, origin: 'registry' });
  }

  if (config.upgradeInsecureRequests === false) {
    deviations.push({
      directive: 'upgrade-insecure-requests',
      kind: 'directive-omitted',
      reason: 'csp.upgradeInsecureRequests is false in the registry.',
      origin: 'registry',
    });
  } else if (insecure.length > 0) {
    deviations.push({
      directive: 'upgrade-insecure-requests',
      kind: 'directive-omitted',
      reason: `The registry declares http: URLs (${[...new Set(insecure)].sort(compareStrings).join(', ')}); upgrading them to https would break those declared loads. Declare https: URLs to get the directive back.`,
      origin: 'automatic',
    });
  } else {
    directives['upgrade-insecure-requests'] = [];
  }

  const { reportUri, reportTo } = config;
  if (reportUri !== undefined) {
    if (/[\s;,"]/.test(reportUri)) throw new Error(`consent-kit: csp.reportUri ${JSON.stringify(reportUri)} cannot be written into a header`);
    directives['report-uri'] = [reportUri];
  }
  if (reportTo !== undefined) {
    if (!/^[A-Za-z0-9_-]+$/.test(reportTo)) throw new Error(`consent-kit: csp.reportTo ${JSON.stringify(reportTo)} is not a group name`);
    directives['report-to'] = [reportTo];
  }
  if (config.reportOnly === true) {
    deviations.push({
      directive: 'policy',
      kind: 'report-only',
      reason: 'csp.reportOnly is true in the registry: violations are reported, nothing is blocked.',
      origin: 'registry',
    });
  }

  const render = (skip: readonly CspDirective[] = []): string =>
    (Object.entries(directives) as [CspDirective, string[]][])
      .filter(([directive]) => !skip.includes(directive))
      .map(([directive, sources]) => [directive, ...sources].join(' '))
      .join('; ');

  const policy: ContentSecurityPolicy = {
    level: deviations.length === 0 ? 'strict' : 'loosened',
    deviations,
    directives,
    headerName: config.reportOnly === true ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy',
    header: render(),
    meta: config.reportOnly === true ? null : render(['frame-ancestors', 'report-uri', 'report-to']),
  };
  if (reportUri !== undefined && reportTo !== undefined) policy.reportingEndpoints = `${reportTo}="${reportUri}"`;
  return policy;
}

/** One line per deviation from the strict policy, for `consent-kit check` and the audit report. Empty when strict. */
export function describeCspDeviations(deviations: readonly CspDeviation[]): string[] {
  return deviations.map((deviation) => {
    const what =
      deviation.kind === 'sources-added'
        ? `${deviation.directive} also allows ${(deviation.sources ?? []).join(' ')}`
        : deviation.kind === 'report-only'
          ? 'the policy is report-only and blocks nothing'
          : `${deviation.directive} is left out`;
    return `${what}${deviation.origin === 'automatic' ? ' (automatic)' : ''}: ${deviation.reason}`;
  });
}
