import type { CspDeviation } from '@consent-kit/compiler';
import type { AppliedPreset, OverrideRecord, Receipts, Registry } from '@consent-kit/schema';
import type { Browser, Page } from 'playwright';

/**
 * The seven checks of spec section 9, the consent-receipts and subject-requests checks, the two coverage
 * classes of 6b that no numbered check owns, and two setup checks: that a guard shipped in the page
 * actually runs, and that the site's own markup and code do not violate its
 * Content-Security-Policy. The last four are derived from what the browser checks' sessions saw.
 */
export const CHECK_IDS = [
  'pre-consent-silence',
  'reject-means-reject',
  'grant-activates-declared',
  'withdrawal-cleans-up',
  'gpc-honoured',
  'undeclared-drift',
  'banner-ux',
  'consent-receipts',
  'subject-requests',
  'attribute-drift',
  'unexercised',
  'guard-installed',
  'csp-violations',
] as const;

export type CheckId = (typeof CHECK_IDS)[number];

export const CHECK_TITLES: Record<CheckId, string> = {
  'pre-consent-silence': '1. Pre-consent silence',
  'reject-means-reject': '2. Reject means reject',
  'grant-activates-declared': '3. Grant activates exactly what is declared',
  'withdrawal-cleans-up': '4. Withdrawal cleans up',
  'gpc-honoured': '5. GPC honoured',
  'undeclared-drift': '6. Undeclared drift',
  'banner-ux': '7. Banner UX',
  'consent-receipts': 'Consent receipts: one per decision',
  'subject-requests': 'Subject requests reachable',
  'attribute-drift': 'Coverage: attribute drift',
  unexercised: 'Coverage: unexercised declarations',
  'guard-installed': 'Setup: runtime guard installed',
  'csp-violations': 'Setup: no Content-Security-Policy violations in the page itself',
};

/**
 * What an observation is about. `script`, `iframe` and `request` are URLs and
 * are matched against the guard manifest's `scripts`, `iframes` and `endpoints`
 * lists; the others are matched by name against the list of the same name.
 */
export type ObservedKind = 'cookie' | 'localStorage' | 'sessionStorage' | 'indexedDB' | 'script' | 'iframe' | 'request';

export interface ObservedCookie {
  domain: string;
  path: string;
  /** Seconds since the epoch, or -1 for a session cookie (Playwright's convention). */
  expires: number;
  sameSite: 'Strict' | 'Lax' | 'None';
  httpOnly: boolean;
  secure: boolean;
  /** Epoch milliseconds at which the audit first saw this cookie with this expiry. */
  firstSeen: number;
}

/** One thing the browser did or holds, as seen by the audit. */
export interface Observation {
  kind: ObservedKind;
  /** Cookie name, storage key, database name, or the URL's origin + pathname (never query or hash). */
  key: string;
  /** Where it was seen: a network request, the cookie jar, the page's storage, or a write intercepted in the page. */
  source: 'request' | 'cookie-jar' | 'storage' | 'write';
  /** Pathname of the audited page at the time. */
  page: string;
  /** What the audit had done so far, e.g. "before any decision". */
  phase: string;
  /** Consent categories the audit had granted when this was observed. */
  granted: string[];
  /** Set when the browser refused the request because of the page's Content-Security-Policy. */
  blockedBy?: 'csp';
  /** Playwright resource type, for requests. */
  resourceType?: string;
  cookie?: ObservedCookie;
}

/** Whether the consent-kit runtime guard was running on one page load. */
export interface GuardStatus {
  /** Pathname of the audited page. */
  page: string;
  phase: string;
  /** The page's HTML contains the inline guard script. */
  present: boolean;
  /** The guard installed: it set `window.__ck_guard`. */
  installed: boolean;
  /** The browser refused an inline script on this page because of the Content-Security-Policy. */
  inlineScriptBlocked: boolean;
}

/**
 * Something in the page itself that its Content-Security-Policy refused and that is not a
 * request to a URL: an inline `<style>` or `style` attribute, an inline script or event
 * handler, `eval`, a `data:` or `blob:` resource. (A refused request is an `Observation`
 * with `blockedBy: 'csp'`.)
 */
export interface PolicyViolation {
  /** Pathname of the audited page. */
  page: string;
  phase: string;
  /** The directive that refused it, e.g. "style-src-attr". */
  directive: string;
  /** What was refused, as the browser names it: "inline", "eval", "data", "blob", … */
  blocked: string;
}

export type FindingCode =
  /** A declared, consent-bound artefact was used while its category was not granted. */
  | 'wrong-purpose'
  /** Observed, but nothing in the registry declares it. */
  | 'undeclared'
  /** Check 3: declared for the granted category, but never observed after the grant. */
  | 'missing'
  /** Check 4: still present after withdrawal. */
  | 'not-cleaned'
  /** Check 4: the artefact never appeared, so its cleanup could not be verified. */
  | 'not-verified'
  /** The banner did what was clicked, but the consent cookie does not say so. */
  | 'consent-not-recorded'
  /** The audit could not operate the banner or the preferences modal. */
  | 'cannot-drive'
  | 'banner-missing'
  | 'banner-without-consent'
  | 'button-missing'
  | 'unequal-weight'
  | 'preferences-unreachable'
  | 'attribute-drift'
  | 'unexercised'
  /** The page ships the inline guard, but it did not install (typically: its text no longer matches the CSP hash). */
  | 'guard-not-installed'
  /** The page's own markup or code was refused by its Content-Security-Policy (inline style or script, eval, data: or blob:). */
  | 'csp-violation'
  /** The runtime guard (record mode) blocked an attempt. Informational. */
  | 'guard-blocked'
  /** Consent receipts: a decision sent no receipt to the declared endpoint. */
  | 'receipt-missing'
  /** Consent receipts: a decision sent more than one. */
  | 'receipt-duplicate'
  /** Consent receipts: the receipt is not of the documented shape, or says something else than the decision. */
  | 'receipt-malformed'
  /** Consent receipts: the registry opts out. A warning that carries the reason. */
  | 'receipts-opted-out'
  /** Consent receipts: the registry asks for consent but has no `receipts` section. */
  | 'receipts-not-stated'
  /** Subject requests: no audited page has the request form, or links to a page that has it. */
  | 'subject-request-form-missing'
  /** Subject requests: the form posts to another origin, or not with POST. */
  | 'subject-request-form-foreign'
  /** Subject requests: the test submission was not answered 303 by the endpoint. */
  | 'subject-request-not-accepted'
  /** Subject requests: submitting the form made the browser contact a third party. */
  | 'subject-request-third-party'
  /** The check itself crashed. */
  | 'check-error';

export interface Finding {
  severity: 'error' | 'warning';
  code: FindingCode;
  message: string;
  /** Registry artefact id, when the finding is about a declared artefact. */
  artefact?: string;
  kind?: ObservedKind;
  key?: string;
  page?: string;
  phase?: string;
  /** The consent category the finding relates to. */
  category?: string;
  /** For `undeclared`: a ready-to-paste `privacy.registry.yaml` artefact entry. */
  registryEntry?: string;
}

export interface CheckResult {
  id: CheckId;
  title: string;
  /** `fail`: at least one error finding. `warn`: only warnings. `skipped`: not selected. */
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  /** Why the check had less to do than usual, e.g. "no purpose asks for consent". */
  note?: string;
  findings: Finding[];
  durationMs: number;
}

/** The four classes of spec 6b layer 4, merged over every check's browser session. */
export interface Coverage {
  /** Artefact ids that were observed at least once. */
  exercised: string[];
  /** Declared, never observed. */
  unexercised: string[];
  undeclared: Finding[];
  wrongPurpose: Finding[];
  attributeDrift: Finding[];
}

export interface AuditReport {
  /** True when no check failed. */
  ok: boolean;
  url: string;
  pages: string[];
  strict: boolean;
  startedAt: string;
  durationMs: number;
  checks: CheckResult[];
  coverage: Coverage;
  summary: { passed: number; warned: number; failed: number; skipped: number };
  /**
   * Present when the registry adopts presets: which ones, and every local
   * override of a preset default ("local drift from the documented default").
   * Informational; it does not affect `ok`.
   */
  presets?: { applied: AppliedPreset[]; overrides: OverrideRecord[] };
  /**
   * How the Content-Security-Policy generated from the registry compares with the strict
   * default: every deviation, with its reason. Informational; it does not affect `ok`.
   * (It describes the generated policy, not the header the audited server actually sent.)
   */
  csp: { level: 'strict' | 'loosened'; deviations: CspDeviation[] };
  /**
   * The registry's `receipts` section: the endpoint the consent-receipts check verified, or
   * the opt-out and its reason (also a warning of that check). Null without a section.
   */
  receipts: Receipts | null;
}

/** CSS selectors for the banner. The defaults are CookieConsent v3's own markup. */
export interface Selectors {
  /** First layer (the consent modal). */
  banner: string;
  accept: string;
  reject: string;
  /** The first layer's button that opens the preferences modal. */
  managePreferences: string;
  preferencesModal: string;
  /** The link or button that reopens the preferences; check 7 requires one in the footer of every page. */
  preferencesLink: string;
  /** `{category}` is replaced with the consent category id. Must select a checkbox. */
  categoryToggle: string;
  save: string;
  rejectInPreferences: string;
}

export interface Tolerances {
  /**
   * Check 7. Accept and Reject have equal size when the smaller one's area and
   * height are each at least `1 - size` of the larger one's. Default 0.25.
   */
  size: number;
  /**
   * Check 7. Equal contrast: for both the text-on-button contrast and the
   * button-on-banner contrast (WCAG contrast ratios), the lower value is at
   * least `1 - contrast` of the higher one. Default 0.25.
   */
  contrast: number;
  /**
   * Attribute drift. A cookie's observed lifetime may differ from the declared
   * duration by this share of the declared duration, and always by one hour. Default 0.01.
   */
  expiry: number;
}

export interface ExerciseContext {
  /** Pathname of the page that was just loaded. */
  path: string;
  phase: string;
  granted: string[];
}

export interface AuditOptions {
  /** The site under audit, e.g. a preview deploy. Its origin is the first party. */
  url: string;
  registry: Registry;
  /**
   * The `presets` of the `parseRegistry` result the registry came from. Copied
   * into the report so that local overrides of preset defaults are visible there.
   */
  presets?: { applied: AppliedPreset[]; overrides: OverrideRecord[] };
  /** Paths (or absolute same-origin URLs) to audit. Default `['/']`. Check 2 needs two to cross a navigation. */
  pages?: string[];
  /** Unexercised declarations fail instead of warn. */
  strict?: boolean;
  /** Run only these checks. Default: all. */
  checks?: readonly CheckId[];
  /** Reuse a browser (must be Chromium). The audit opens and closes its own contexts. */
  browser?: Browser;
  headless?: boolean;
  /** How many browser contexts may be open at once; checks and their sessions run in parallel up to this. Default 6. */
  concurrency?: number;
  /** A page has settled when no request has started or finished for this long. Default 300 ms. */
  settleMs?: number;
  /** Limit for one navigation or one click. Default 8000 ms. */
  timeoutMs?: number;
  /** Name of CookieConsent's consent cookie. Default "cc_cookie". */
  consentCookieName?: string;
  selectors?: Partial<Selectors>;
  tolerances?: Partial<Tolerances>;
  /**
   * Called after every page load, so project-specific interactions (a theme
   * toggle, a form) are exercised and their artefacts count as observed.
   */
  exercise?: (page: Page, context: ExerciseContext) => Promise<void>;
}
