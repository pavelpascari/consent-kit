/**
 * The seven checks of spec section 9, and the consent-receipts check. Each one opens its own fresh browser
 * context(s), so they are independent and can run in parallel.
 *
 * Who reports what. Checks 1-5 judge DECLARED artefacts against the consent
 * state the audit put the banner in. Anything that is not in the registry at
 * all is reported once, by check 6, which walks the whole journey (every page
 * before a decision, then every page after accepting everything). A failure is
 * therefore attributable to one check instead of being repeated in five.
 */
import type { Registry } from '@consent-kit/schema';
import type { Browser } from 'playwright';
import { describe, exercisedIds, undeclared, wrongPurpose } from './analysis.ts';
import { acceptAll, ConsentNotRecordedError, DriveError, isVisible, rejectAll, saveCategories, type Banner } from './banner.ts';
import { boundTo, classify, expectedFor, type Declared } from './matching.ts';
import { expectedReceipt, receiptFindings } from './receipts.ts';
import { Session, type SessionConfig, type SessionOptions, type Snapshot } from './session.ts';
import type { CheckId, Finding, GuardStatus, Observation, Tolerances, PolicyViolation } from './types.ts';
import { compareWeight, type ButtonMeasure } from './ux.ts';

export interface CheckEnvironment {
  browser: Browser;
  registry: Registry;
  declared: Declared;
  banner: Banner;
  session: SessionConfig;
  /** At least one. */
  pages: string[];
  tolerances: Tolerances;
  /** Caps how many browser contexts are open at once, across all checks. */
  limit: <T>(task: () => Promise<T>) => Promise<T>;
}

export interface CheckOutcome {
  findings: Finding[];
  /** Everything the check's sessions observed, for the coverage report. */
  observations: Observation[];
  /** Whether the page's guard was running, per snapshot of the check's sessions. */
  guard: GuardStatus[];
  /** What the page's Content-Security-Policy refused in the page itself (not requests). */
  violations: PolicyViolation[];
  /** Why the check had less to do than usual, shown next to its title (e.g. "no purpose asks for consent"). */
  note?: string;
}

/** The note of the checks that drive the banner, on a site that rightly has none. */
export const NOTHING_TO_CONSENT = 'no purpose asks for consent';

export type BrowserCheckId = Exclude<CheckId, 'attribute-drift' | 'unexercised' | 'guard-installed' | 'csp-violations'>;

const BEFORE = 'before any decision';

/** Turns what went wrong while operating the banner into a finding. Anything else is a crash and is rethrown. */
function driveFinding(error: unknown, context: string, category?: string): Finding {
  if (error instanceof ConsentNotRecordedError) {
    return { severity: 'error', code: 'consent-not-recorded', message: `${context}: ${error.message}`, category };
  }
  if (error instanceof DriveError) {
    return { severity: 'error', code: 'cannot-drive', message: `${context}: ${error.message}`, category };
  }
  throw error;
}

/** Attempts the page's runtime guard stopped. They never took effect, so they are warnings. */
function guardWarnings(session: Session): Finding[] {
  return session.guardBlocked.map((blocked) => ({
    severity: 'warning' as const,
    code: 'guard-blocked' as const,
    message:
      `the runtime guard blocked ${blocked.kind} "${blocked.key}"` +
      (blocked.artefact ? ` (artefact "${blocked.artefact}")` : '') +
      ` ${blocked.phase} on ${blocked.page}: the page tried to use it without consent.`,
    artefact: blocked.artefact ?? undefined,
    key: blocked.key,
    page: blocked.page,
    phase: blocked.phase,
  }));
}

/** What a check's sessions saw, collected as they close. */
interface Seen {
  observations: Observation[];
  guard: GuardStatus[];
  violations: PolicyViolation[];
}

/** Runs `run` in a fresh context (within `env.limit`) and keeps what it observed. */
function withSession(env: CheckEnvironment, seen: Seen, options: SessionOptions, run: (session: Session) => Promise<Finding[]>): Promise<Finding[]> {
  return env.limit(async () => {
    const session = await Session.open(env.browser, env.session, options);
    try {
      return await run(session);
    } finally {
      seen.observations.push(...session.observations);
      seen.guard.push(...session.guardStatus);
      seen.violations.push(...session.policyViolations);
      await session.close();
    }
  });
}

/** One fresh session per item, in parallel; findings keep the order of `items`. */
async function perSession<T>(env: CheckEnvironment, items: readonly T[], run: (item: T, session: Session) => Promise<Finding[]>): Promise<CheckOutcome> {
  const seen: Seen = { observations: [], guard: [], violations: [] };
  const findings = await Promise.all(items.map((item) => withSession(env, seen, {}, (session) => run(item, session))));
  return { findings: findings.flat(), ...seen };
}

async function oneSession(env: CheckEnvironment, options: SessionOptions, run: (session: Session) => Promise<Finding[]>): Promise<CheckOutcome> {
  const seen: Seen = { observations: [], guard: [], violations: [] };
  const findings = await withSession(env, seen, options, run);
  return { findings, ...seen };
}

/** 1. Each page, fresh storage, no interaction: nothing consent-bound may be used. */
function preConsentSilence(env: CheckEnvironment): Promise<CheckOutcome> {
  return perSession(env, env.pages, async (page, session) => {
    session.setPhase(BEFORE, []);
    await session.visit(page);
    return [...wrongPurpose(env.declared, session.observations), ...guardWarnings(session)];
  });
}

/** 2. Click Reject, then navigate: still nothing consent-bound. */
function rejectMeansReject(env: CheckEnvironment): Promise<CheckOutcome> {
  // Nothing to reject: check 1 already covers the site before (and without) any decision.
  if (env.declared.consentCategories.length === 0) return Promise.resolve({ findings: [], ...NO_SESSIONS, note: NOTHING_TO_CONSENT });
  return oneSession(env, {}, async (session) => {
    const [first, ...rest] = env.pages as [string, ...string[]];
    session.setPhase(BEFORE, []);
    await session.visit(first);
    const mark = session.mark();
    try {
      await rejectAll(session, env.banner, 'after rejecting');
    } catch (error) {
      return [driveFinding(error, 'could not reject')];
    }
    // With a single audited page the navigation is a reload of it.
    for (const page of rest.length > 0 ? [...rest, first] : [first]) await session.visit(page);
    return [...wrongPurpose(env.declared, session.observations.slice(mark)), ...guardWarnings(session)];
  });
}

/** Grants one category through the preferences modal, on the first page, then walks the other pages. */
async function grantOnly(env: CheckEnvironment, session: Session, category: string): Promise<{ baseline: Snapshot; mark: number }> {
  const [first, ...rest] = env.pages as [string, ...string[]];
  session.setPhase(BEFORE, []);
  const baseline = await session.visit(first);
  const mark = session.mark();
  await saveCategories(session, env.banner, [category], `after granting only "${category}"`);
  for (const page of rest) await session.visit(page);
  return { baseline, mark };
}

/**
 * 3. Grant each category alone: what appears afterwards must be exactly what the
 * registry declares for it. "Appears" is a delta: requests made after the grant,
 * and cookies / keys that were not there before it (what was already there is
 * check 1's business).
 */
function grantActivatesDeclared(env: CheckEnvironment): Promise<CheckOutcome> {
  return perSession(env, env.declared.consentCategories, async (category, session) => {
    let granted: { baseline: Snapshot; mark: number };
    try {
      granted = await grantOnly(env, session, category);
    } catch (error) {
      return [driveFinding(error, `could not grant "${category}"`, category)];
    }
    const after = session.observations.slice(granted.mark);
    const fresh = after.filter((o) => o.source === 'request' || o.source === 'write' || !granted.baseline.has(`${o.kind}|${o.key}`));

    const findings: Finding[] = [];
    for (const finding of wrongPurpose(env.declared, fresh)) {
      findings.push({
        ...finding,
        message:
          `extra: granting only "${category}" also activated ${describe(finding.kind ?? 'request', finding.key ?? '')} ` +
          `(artefact "${finding.artefact}"), which needs consent to: ${finding.category}.`,
        category,
      });
    }
    const seen = exercisedIds(env.declared, after);
    for (const artefact of expectedFor(env.declared, category)) {
      if (seen.has(artefact.id)) continue;
      findings.push({
        severity: 'error',
        code: 'missing',
        message:
          `missing: ${describe(artefact.kind, artefact.label)} (artefact "${artefact.id}") is declared for "${category}" ` +
          `but was not observed after granting it on ${env.pages.join(', ')}.`,
        artefact: artefact.id,
        kind: artefact.kind,
        key: artefact.label,
        category,
      });
    }
    return findings;
  });
}

const STORED_KINDS = new Set(['cookie', 'localStorage', 'sessionStorage', 'indexedDB']);

/**
 * 4. Grant, then withdraw: the category's declared cookies and storage keys must
 * be gone, and stay gone after a reload. Categories that declare no cookie or
 * key (only scripts, iframes, endpoints) have nothing to leave behind and are
 * not driven.
 */
function withdrawalCleansUp(env: CheckEnvironment): Promise<CheckOutcome> {
  const stored = (category: string) => boundTo(env.declared, category).filter((artefact) => STORED_KINDS.has(artefact.kind));
  const categories = env.declared.consentCategories.filter((category) => stored(category).length > 0);

  return perSession(env, categories, async (category, session) => {
    const targets = stored(category);
    const targetIds = new Set(targets.map((artefact) => artefact.id));
    /** Target artefact id -> the concrete `kind "key"` that is present in a snapshot. */
    const present = (snapshot: Snapshot): Map<string, string> => {
      const found = new Map<string, string>();
      for (const item of snapshot) {
        const separator = item.indexOf('|');
        const kind = item.slice(0, separator) as Observation['kind'];
        const key = item.slice(separator + 1);
        const verdict = classify(env.declared, kind, key, []);
        if (verdict.status === 'declared' && targetIds.has(verdict.entry.id)) found.set(verdict.entry.id, describe(kind, key));
      }
      return found;
    };

    const findings: Finding[] = [];
    try {
      await grantOnly(env, session, category);
    } catch (error) {
      return [driveFinding(error, `could not grant "${category}"`, category)];
    }
    const whileGranted = present(session.latest);
    for (const artefact of targets) {
      if (whileGranted.has(artefact.id)) continue;
      findings.push({
        severity: 'warning',
        code: 'not-verified',
        message: `${describe(artefact.kind, artefact.label)} (artefact "${artefact.id}") was never set while "${category}" was granted, so its cleanup could not be verified.`,
        artefact: artefact.id,
        category,
      });
    }

    const phase = `after withdrawing "${category}"`;
    let withdrawnOn = env.pages[env.pages.length - 1] as string;
    try {
      // Withdraw from the first page that offers the preferences link, starting with the one that is open
      // (that every page offers it is check 7's concern).
      const candidates = [withdrawnOn, ...env.pages.filter((page) => page !== withdrawnOn)];
      for (const [index, page] of candidates.entries()) {
        if (index > 0) await session.visit(page);
        withdrawnOn = page;
        if (await isVisible(session, env.banner.selectors.preferencesLink, index === candidates.length - 1)) break;
      }
      await saveCategories(session, env.banner, [], phase);
    } catch (error) {
      return [...findings, driveFinding(error, `could not withdraw "${category}"`, category)];
    }
    const leftBehind = present(session.latest);
    const afterReload = present(await session.visit(withdrawnOn));
    for (const artefact of targets) {
      const stillThere = leftBehind.get(artefact.id);
      const backAgain = afterReload.get(artefact.id);
      if (stillThere === undefined && backAgain === undefined) continue;
      findings.push({
        severity: 'error',
        code: 'not-cleaned',
        message:
          `${stillThere ?? backAgain} (artefact "${artefact.id}") ` +
          (stillThere !== undefined ? `was still present after withdrawing "${category}"` : `came back on the next page load after withdrawing "${category}"`) +
          `. Declared cookies and storage keys must be removed on withdrawal.`,
        artefact: artefact.id,
        kind: artefact.kind,
        key: artefact.label,
        category,
        phase,
      });
    }
    return findings;
  });
}

/** 5. With `Sec-GPC: 1` and `navigator.globalPrivacyControl`, and no interaction: nothing consent-bound on any page. */
function gpcHonoured(env: CheckEnvironment): Promise<CheckOutcome> {
  return oneSession(env, { gpc: true }, async (session) => {
    session.setPhase('with the GPC signal set', []);
    for (const page of env.pages) await session.visit(page);
    return [...wrongPurpose(env.declared, session.observations), ...guardWarnings(session)];
  });
}

/** 6. The whole journey, before and after accepting everything: every cookie, key and third-party URL must be declared. */
function undeclaredDrift(env: CheckEnvironment): Promise<CheckOutcome> {
  return oneSession(env, {}, async (session) => {
    const findings: Finding[] = [];
    session.setPhase(BEFORE, []);
    for (const page of env.pages) await session.visit(page);
    // Without a consent purpose there is no banner to accept: the journey before a decision is the whole journey.
    if (env.declared.consentCategories.length === 0) return undeclared(env.declared, session.observations);
    try {
      // The banner is on whichever page is open; the decision applies to the whole site.
      await acceptAll(session, env.banner, 'after accepting all');
      for (const page of env.pages) await session.visit(page);
    } catch (error) {
      const finding = driveFinding(error, 'could not accept all, so only the journey before a decision was checked');
      findings.push({ ...finding, severity: 'warning' });
    }
    return [...findings, ...undeclared(env.declared, session.observations)];
  });
}

/**
 * 7, for a registry with no consent purpose: a banner would ask for a consent nothing needs,
 * which misleads visitors about what the site does. Every audited page must show none.
 */
async function noBannerWanted(env: CheckEnvironment): Promise<CheckOutcome> {
  const outcome = await oneSession(env, {}, async (session) => {
    const findings: Finding[] = [];
    session.setPhase(BEFORE, []);
    for (const page of env.pages) {
      await session.visit(page);
      if (await isVisible(session, env.banner.selectors.banner)) {
        findings.push({
          severity: 'error',
          code: 'banner-without-consent',
          message: `a consent banner (${env.banner.selectors.banner}) is visible on ${page}, but no purpose in the registry asks for consent. Remove the banner, or declare the purpose it asks about.`,
          page,
        });
      }
    }
    return findings;
  });
  return { ...outcome, note: NOTHING_TO_CONSENT };
}

async function measure(session: Session, selector: string): Promise<ButtonMeasure> {
  return session.page
    .locator(selector)
    .first()
    .evaluate((element): ButtonMeasure => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const backgrounds: string[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) backgrounds.push(getComputedStyle(node).backgroundColor);
      return {
        label: (element.textContent ?? '').trim(),
        width: rect.width,
        height: rect.height,
        fontSize: parseFloat(style.fontSize),
        color: style.color,
        backgrounds,
        opacity: parseFloat(style.opacity),
      };
    });
}

/**
 * 7. Accept and Reject both on the first layer with equal visual weight (see
 * `compareWeight` for the definition), and the preferences reachable from the
 * footer of every audited page.
 */
function bannerUx(env: CheckEnvironment): Promise<CheckOutcome> {
  const { selectors } = env.banner;
  if (env.declared.consentCategories.length === 0) return noBannerWanted(env);
  return oneSession(env, {}, async (session) => {
    const findings: Finding[] = [];
    const [first] = env.pages as [string, ...string[]];
    session.setPhase(BEFORE, []);
    await session.visit(first);

    if (!(await isVisible(session, selectors.banner))) {
      findings.push({
        severity: 'error',
        code: 'banner-missing',
        message: `no consent banner (${selectors.banner}) is visible on ${first} for a visitor who has not decided yet.`,
        page: first,
      });
    } else {
      const hasAccept = await isVisible(session, selectors.accept);
      const hasReject = await isVisible(session, selectors.reject);
      for (const [present, name, selector] of [
        [hasAccept, 'Accept', selectors.accept],
        [hasReject, 'Reject', selectors.reject],
      ] as const) {
        if (present) continue;
        findings.push({
          severity: 'error',
          code: 'button-missing',
          message: `the first layer of the banner has no visible ${name} button (${selector}). Accept and Reject must both be one click away.`,
          page: first,
        });
      }
      if (hasAccept && hasReject) {
        const comparison = compareWeight(await measure(session, selectors.accept), await measure(session, selectors.reject), env.tolerances);
        if (!comparison.equal) {
          findings.push({
            severity: 'error',
            code: 'unequal-weight',
            message: `Accept and Reject do not have equal visual weight: ${comparison.differences.join('; ')}.`,
            page: first,
          });
        }
      }
    }

    // Get the banner out of the way the way a visitor would, then look for the footer link on every page.
    try {
      await rejectAll(session, env.banner, 'after rejecting');
    } catch {
      await acceptAll(session, env.banner, 'after accepting all').catch(() => undefined);
    }
    for (const page of env.pages) {
      await session.visit(page);
      let reason: string | null = null;
      if (!(await isVisible(session, selectors.preferencesLink))) {
        reason = `no visible preferences link (${selectors.preferencesLink})`;
      } else {
        // Click the footer link itself, not whatever else could open the modal.
        const opened = await session.page
          .locator(selectors.preferencesLink)
          .first()
          .click()
          .then(() => isVisible(session, selectors.preferencesModal))
          .catch(() => false);
        if (!opened) reason = `clicking the preferences link (${selectors.preferencesLink}) did not open the preferences modal (${selectors.preferencesModal})`;
      }
      if (reason === null) continue;
      findings.push({
        severity: 'error',
        code: 'preferences-unreachable',
        message: `the privacy preferences cannot be reopened from the footer of ${page}: ${reason}.`,
        page,
      });
    }
    return findings;
  });
}

const NO_SESSIONS = { observations: [], guard: [], violations: [] };

/**
 * Consent receipts. With `receipts.endpoint` declared: accepting everything, rejecting
 * everything (each in a fresh context) and then withdrawing what was accepted must each
 * POST exactly one receipt to the endpoint, of the documented shape and saying what was
 * decided. With the opt-out: a warning that states it with its reason, never a silent pass.
 */
function consentReceipts(env: CheckEnvironment): Promise<CheckOutcome> {
  const receipts = env.registry.receipts;
  const categories = env.declared.consentCategories;
  if (receipts === undefined) {
    if (categories.length === 0) return Promise.resolve({ findings: [], ...NO_SESSIONS });
    return Promise.resolve({
      findings: [
        {
          severity: 'error',
          code: 'receipts-not-stated',
          message: `the registry asks for consent (${categories.join(', ')}) but has no "receipts" section, so nothing says where the proof of a decision goes. "consent-kit check" refuses such a registry.`,
        },
      ],
      ...NO_SESSIONS,
    });
  }
  if ('optOut' in receipts) {
    return Promise.resolve({
      findings: [
        {
          severity: 'warning',
          code: 'receipts-opted-out',
          message: `NOT CHECKED: the registry opts out of consent receipts, so no visitor's decision is recorded beyond the consent cookie in their browser. Reason given: ${receipts.optOut.reason}`,
        },
      ],
      ...NO_SESSIONS,
    });
  }

  const endpoint = new URL(receipts.endpoint, env.session.siteUrl);
  const target = endpoint.origin + endpoint.pathname;
  const toEndpoint = (session: Session, from: number) =>
    session.posts.slice(from).filter((post) => {
      const url = new URL(post.url);
      return url.origin + url.pathname === target;
    });
  /** Runs one decision and judges the receipts it sent. */
  const judge = async (session: Session, decision: string, event: 'first' | 'change', granted: readonly string[], decide: () => Promise<unknown>): Promise<Finding[]> => {
    const from = session.posts.length;
    try {
      await decide();
    } catch (error) {
      return [driveFinding(error, `could not ${decision}`)];
    }
    // A beacon sent as the page reloads (the example reloads on a withdrawal) can be reported
    // late on a busy machine: wait for the first one, then once more for a duplicate.
    const deadline = Date.now() + env.session.timeoutMs;
    while (toEndpoint(session, from).length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    await new Promise((resolve) => setTimeout(resolve, env.session.settleMs));
    await session.settle();
    const expected = { ...expectedReceipt(env.registry, event, granted), consentId: await session.consentId() };
    return receiptFindings(toEndpoint(session, from), expected, decision, target);
  };

  return perSession(env, ['accept', 'reject'] as const, async (journey, session) => {
    const [first] = env.pages as [string, ...string[]];
    session.setPhase(BEFORE, []);
    await session.visit(first);
    if (journey === 'reject') return judge(session, 'rejecting all', 'first', [], () => rejectAll(session, env.banner, 'after rejecting'));
    const accepted = await judge(session, 'accepting all', 'first', categories, () => acceptAll(session, env.banner, 'after accepting all'));
    if (accepted.some((finding) => finding.code === 'cannot-drive' || finding.code === 'consent-not-recorded')) return accepted;
    const withdrawn = await judge(session, 'withdrawing everything after accepting it', 'change', [], () =>
      saveCategories(session, env.banner, [], 'after withdrawing everything'),
    );
    return [...accepted, ...withdrawn];
  });
}

export const BROWSER_CHECKS: Record<BrowserCheckId, (env: CheckEnvironment) => Promise<CheckOutcome>> = {
  'pre-consent-silence': preConsentSilence,
  'reject-means-reject': rejectMeansReject,
  'grant-activates-declared': grantActivatesDeclared,
  'withdrawal-cleans-up': withdrawalCleansUp,
  'gpc-honoured': gpcHonoured,
  'undeclared-drift': undeclaredDrift,
  'banner-ux': bannerUx,
  'consent-receipts': consentReceipts,
};
