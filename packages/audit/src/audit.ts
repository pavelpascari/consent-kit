import { contentSecurityPolicy } from '@consent-kit/compiler';
import { chromium, type Browser } from 'playwright';
import { attributeDrift, coverageOf, DEFAULT_TOLERANCES, exercisedIds, guardNotInstalled, policyViolationFindings, undeclared, unexercised } from './analysis.ts';
import { DEFAULT_SELECTORS } from './banner.ts';
import { BROWSER_CHECKS, type BrowserCheckId, type CheckEnvironment, type CheckOutcome } from './checks.ts';
import { declare } from './matching.ts';
import { CHECK_IDS, CHECK_TITLES, type AuditOptions, type AuditReport, type CheckId, type CheckResult, type Finding, type GuardStatus, type Observation, type PolicyViolation } from './types.ts';

const DEFAULTS = { concurrency: 6, settleMs: 300, timeoutMs: 8000, consentCookieName: 'cc_cookie' };

function statusOf(findings: readonly Finding[]): CheckResult['status'] {
  if (findings.some((finding) => finding.severity === 'error')) return 'fail';
  return findings.length > 0 ? 'warn' : 'pass';
}

/** A semaphore: at most `max` tasks run at once; the rest wait their turn. */
function limiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

/**
 * Audits a running site against its registry: the seven checks of spec
 * section 9, each in its own fresh Chromium context, plus the coverage
 * classification of section 6b over everything those sessions observed, plus
 * the check that a guard shipped in the page is really running.
 *
 * Never throws for a failing site; a check that crashes is reported as failed
 * with a `check-error` finding. Throws only for unusable options.
 */
export async function runAudit(options: AuditOptions): Promise<AuditReport> {
  const started = Date.now();
  const site = new URL(options.url);
  if (site.protocol !== 'http:' && site.protocol !== 'https:') throw new Error(`consent-kit audit: "${options.url}" is not an http(s) URL`);
  const pages = options.pages && options.pages.length > 0 ? [...options.pages] : ['/'];
  for (const page of pages) {
    if (new URL(page, site).origin !== site.origin) throw new Error(`consent-kit audit: page "${page}" is not on ${site.origin}`);
  }
  const selected = new Set<CheckId>(options.checks ?? CHECK_IDS);
  for (const id of selected) if (!CHECK_IDS.includes(id)) throw new Error(`consent-kit audit: unknown check "${String(id)}"`);
  const strict = options.strict === true;
  const tolerances = { ...DEFAULT_TOLERANCES, ...options.tolerances };
  const declared = declare(options.registry, site.href);

  const ownBrowser = options.browser === undefined;
  const browser: Browser = options.browser ?? (await chromium.launch({ headless: options.headless ?? true }));
  const env: CheckEnvironment = {
    browser,
    registry: options.registry,
    declared,
    banner: { selectors: { ...DEFAULT_SELECTORS, ...options.selectors }, categories: declared.consentCategories },
    session: {
      siteUrl: site.href,
      settleMs: options.settleMs ?? DEFAULTS.settleMs,
      timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs,
      consentCookieName: options.consentCookieName ?? DEFAULTS.consentCookieName,
      exercise: options.exercise,
    },
    pages,
    tolerances,
    limit: limiter(Math.max(1, options.concurrency ?? DEFAULTS.concurrency)),
  };

  const results = new Map<CheckId, CheckResult>();
  const observations: Observation[] = [];
  const guardStatuses: GuardStatus[] = [];
  const violations: PolicyViolation[] = [];
  /** Observations of every check except check 6, whose own findings already cover its session. */
  const elsewhere: Observation[] = [];
  try {
    const ids = (Object.keys(BROWSER_CHECKS) as BrowserCheckId[]).filter((id) => selected.has(id));
    const outcomes = await Promise.all(
      ids.map(async (id) => {
        const checkStarted = Date.now();
        let outcome: CheckOutcome;
        try {
          outcome = await BROWSER_CHECKS[id](env);
        } catch (error) {
          const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
          outcome = { findings: [{ severity: 'error', code: 'check-error', message: `the check could not complete: ${message}` }], observations: [], guard: [], violations: [] };
        }
        return { id, outcome, durationMs: Date.now() - checkStarted };
      }),
    );
    for (const { id, outcome, durationMs } of outcomes) {
      observations.push(...outcome.observations);
      guardStatuses.push(...outcome.guard);
      violations.push(...outcome.violations);
      if (id !== 'undeclared-drift') elsewhere.push(...outcome.observations);
      results.set(id, { id, title: CHECK_TITLES[id], status: statusOf(outcome.findings), findings: outcome.findings, durationMs, ...(outcome.note ? { note: outcome.note } : {}) });
    }
  } finally {
    if (ownBrowser) await browser.close();
  }

  // Check 6 owns everything undeclared, including what only another check's journey ran into
  // (for example a cookie that first appears after a withdrawal).
  const drift = results.get('undeclared-drift');
  if (drift) {
    const known = new Set(drift.findings.map((finding) => `${finding.kind}|${finding.key}`));
    drift.findings.push(...undeclared(declared, elsewhere).filter((finding) => !known.has(`${finding.kind}|${finding.key}`)));
    drift.status = statusOf(drift.findings);
  }
  if (selected.has('attribute-drift')) {
    const findings = attributeDrift(options.registry, declared, observations, tolerances);
    results.set('attribute-drift', { id: 'attribute-drift', title: CHECK_TITLES['attribute-drift'], status: statusOf(findings), findings, durationMs: 0 });
  }
  if (selected.has('unexercised')) {
    const findings = unexercised(declared, exercisedIds(declared, observations), strict);
    results.set('unexercised', { id: 'unexercised', title: CHECK_TITLES.unexercised, status: statusOf(findings), findings, durationMs: 0 });
  }

  if (selected.has('guard-installed')) {
    const findings = guardNotInstalled(guardStatuses);
    results.set('guard-installed', { id: 'guard-installed', title: CHECK_TITLES['guard-installed'], status: statusOf(findings), findings, durationMs: 0 });
  }

  if (selected.has('csp-violations')) {
    const findings = policyViolationFindings(violations, guardStatuses);
    results.set('csp-violations', { id: 'csp-violations', title: CHECK_TITLES['csp-violations'], status: statusOf(findings), findings, durationMs: 0 });
  }

  const { level, deviations } = contentSecurityPolicy(options.registry);
  const checks = CHECK_IDS.map(
    (id): CheckResult => results.get(id) ?? { id, title: CHECK_TITLES[id], status: 'skipped', findings: [], durationMs: 0 },
  );
  const count = (status: CheckResult['status']) => checks.filter((check) => check.status === status).length;
  return {
    ok: count('fail') === 0,
    url: site.href,
    pages,
    strict,
    startedAt: new Date(started).toISOString(),
    durationMs: Date.now() - started,
    checks,
    coverage: coverageOf(options.registry, declared, observations, { strict, tolerances }),
    summary: { passed: count('pass'), warned: count('warn'), failed: count('fail'), skipped: count('skipped') },
    csp: { level, deviations },
    receipts: options.registry.receipts ?? null,
    ...(options.presets && options.presets.applied.length > 0
      ? { presets: { applied: options.presets.applied, overrides: options.presets.overrides } }
      : {}),
  };
}
