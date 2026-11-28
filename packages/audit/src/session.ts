/**
 * One fresh browser context under observation. Everything the audit knows about
 * a page comes from here:
 *
 *  - every request the context makes (Playwright's `request` event), minus the
 *    internal traffic of cross-origin iframes, and the body of every POST;
 *  - the browser's own view at each snapshot: `context.cookies()` (HttpOnly
 *    included), the page's localStorage / sessionStorage keys and IndexedDB names;
 *  - writes intercepted in the page (`document.cookie`, `Storage#setItem`), so a
 *    key that is written and removed again between two snapshots is still seen;
 *  - Content-Security-Policy violations, so a hard-coded tag the CSP stopped is
 *    still reported;
 *  - when the page runs the consent-kit guard in `record` mode, the attempts it
 *    blocked (`window.__ck_observed`);
 *  - whether a guard shipped in the page is actually running: its script in the
 *    HTML, its install marker (`window.__ck_guard`), and whether the browser
 *    refused an inline script because of the Content-Security-Policy.
 */
import type { Browser, BrowserContext, Page, Request } from 'playwright';
import type { SentReceipt } from './receipts.ts';
import type { ExerciseContext, GuardStatus, Observation, ObservedCookie, ObservedKind, PolicyViolation } from './types.ts';

export interface SessionConfig {
  siteUrl: string;
  settleMs: number;
  timeoutMs: number;
  consentCookieName: string;
  exercise?: (page: Page, context: ExerciseContext) => Promise<void>;
}

export interface SessionOptions {
  /** Send `Sec-GPC: 1` and expose `navigator.globalPrivacyControl === true`. */
  gpc?: boolean;
}

/** What the browser held at one moment, as `kind|key` strings. */
export type Snapshot = Set<string>;

export interface GuardBlocked {
  kind: string;
  key: string;
  artefact: string | null;
  page: string;
  phase: string;
}

interface RecorderEntry {
  t: 'write' | 'csp';
  kind?: ObservedKind;
  key?: string;
  url?: string;
  directive?: string;
}

const BINDING = '__ckAuditRecord';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs in every document before any page script. Serialised with `toString()`,
 * so it must not reference anything outside itself.
 */
function recorder(options: { gpc: boolean; binding: string }): void {
  // CookieConsent's default `hideFromBots` stops it entirely when
  // `navigator.webdriver` is true; the audit must see what a visitor sees.
  try {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true });
  } catch {
    // keep going: the banner check will report a missing banner
  }
  if (options.gpc) {
    try {
      Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true });
    } catch {
      // not definable: the Sec-GPC header is still sent
    }
  }
  if (window.top !== window) return;

  const send = (entry: object) => {
    try {
      (window as unknown as Record<string, (entry: object) => void>)[options.binding]?.(entry);
    } catch {
      // the binding is gone during teardown
    }
  };

  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
  if (cookie?.set && cookie.get) {
    const nativeSet = cookie.set;
    Object.defineProperty(Document.prototype, 'cookie', {
      configurable: true,
      enumerable: cookie.enumerable,
      get: cookie.get,
      set(this: Document, value: string) {
        try {
          const parts = String(value).split(';');
          const first = parts[0] ?? '';
          const name = first.includes('=') ? first.slice(0, first.indexOf('=')).trim() : '';
          let maxAge: number | null = null;
          let expires: number | null = null;
          for (const part of parts.slice(1)) {
            const [rawName, ...rest] = part.split('=');
            const attribute = (rawName ?? '').trim().toLowerCase();
            const attributeValue = rest.join('=').trim();
            if (attribute === 'max-age' && /^-?\d+$/.test(attributeValue)) maxAge = Number(attributeValue);
            if (attribute === 'expires') expires = Date.parse(attributeValue);
          }
          const deletion = maxAge !== null ? maxAge <= 0 : expires !== null && expires <= Date.now();
          if (!deletion) send({ t: 'write', kind: 'cookie', key: name });
        } catch {
          // never break the page's own write
        }
        nativeSet.call(this, value);
      },
    });
  }

  const nativeSetItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    try {
      let kind: string | null = null;
      try {
        kind = this === window.localStorage ? 'localStorage' : this === window.sessionStorage ? 'sessionStorage' : null;
      } catch {
        // storage unavailable
      }
      if (kind) send({ t: 'write', kind, key: String(key) });
    } catch {
      // never break the page's own write
    }
    nativeSetItem.call(this, key, value);
  };

  document.addEventListener('securitypolicyviolation', (event) => {
    send({ t: 'csp', url: event.blockedURI, directive: event.effectiveDirective });
  });
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

function stripQuery(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin + parsed.pathname;
  } catch {
    return null;
  }
}

export class Session {
  readonly observations: Observation[] = [];
  readonly guardBlocked: GuardBlocked[] = [];
  /** One entry per snapshot: was the page's guard running? */
  readonly guardStatus: GuardStatus[] = [];
  /** Every POST the context sent, with its body: what the consent-receipts check reads. */
  readonly posts: SentReceipt[] = [];
  /** What the page's Content-Security-Policy refused that is not a request: inline styles and scripts, eval, data: and blob:. */
  readonly policyViolations: PolicyViolation[] = [];
  /** Pathnames of pages on which the CSP refused an inline script. */
  private readonly inlineBlocked = new Set<string>();
  /** The most recent snapshot. */
  latest: Snapshot = new Set();

  private phase = 'before any decision';
  private granted: string[] = [];
  private path = '/';
  private inflight = 0;
  private lastActivity = Date.now();
  private readonly firstSeen = new Map<string, number>();
  private readonly byRequest = new WeakMap<Request, Observation>();
  private readonly siteOrigin: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly config: SessionConfig;

  // No parameter properties: this file also runs under Node's type stripping.
  private constructor(context: BrowserContext, page: Page, config: SessionConfig) {
    this.context = context;
    this.page = page;
    this.config = config;
    this.siteOrigin = new URL(config.siteUrl).origin;
  }

  static async open(browser: Browser, config: SessionConfig, options: SessionOptions = {}): Promise<Session> {
    const gpc = options.gpc === true;
    const context = await browser.newContext(gpc ? { extraHTTPHeaders: { 'Sec-GPC': '1' } } : {});
    context.setDefaultTimeout(config.timeoutMs);
    context.setDefaultNavigationTimeout(config.timeoutMs);
    const page = await context.newPage();
    const session = new Session(context, page, config);
    await context.exposeBinding(BINDING, (source, entry: RecorderEntry) => {
      if (source.frame === page.mainFrame()) session.record(entry);
    });
    await context.addInitScript(recorder, { gpc, binding: BINDING });
    context.on('request', (request) => session.onRequest(request));
    context.on('requestfinished', () => session.onRequestDone());
    context.on('requestfailed', (request) => {
      session.onRequestDone();
      const observation = session.byRequest.get(request);
      if (observation && request.failure()?.errorText === 'csp') observation.blockedBy = 'csp';
    });
    return session;
  }

  /** Labels what follows. Call it just before the click that changes the consent state. */
  setPhase(phase: string, granted: Iterable<string>): void {
    this.phase = phase;
    this.granted = [...granted];
  }

  /** Index into `observations`: everything from here on happened after this call. */
  mark(): number {
    return this.observations.length;
  }

  private push(observation: Omit<Observation, 'page' | 'phase' | 'granted'>): Observation {
    const full: Observation = { ...observation, page: this.path, phase: this.phase, granted: [...this.granted] };
    this.observations.push(full);
    return full;
  }

  private record(entry: RecorderEntry): void {
    this.lastActivity = Date.now();
    if (entry.t === 'write' && entry.kind && typeof entry.key === 'string') {
      this.push({ kind: entry.kind, key: entry.key, source: 'write' });
      return;
    }
    if (entry.t === 'csp' && !/^https?:\/\//i.test(entry.url ?? '')) {
      // Not a request: something in the page itself that the policy refused. An inline <script>
      // may be a guard whose text no longer matches its hash, which the guard check explains.
      const directive = entry.directive ?? '';
      const blocked = entry.url || 'inline';
      if (blocked === 'inline' && directive.startsWith('script-src')) this.inlineBlocked.add(this.path);
      this.policyViolations.push({ page: this.path, phase: this.phase, directive, blocked });
      return;
    }
    if (entry.t === 'csp' && entry.url) {
      const key = stripQuery(entry.url);
      if (!key) return;
      // The request event normally reports the same attempt; keep one record of it.
      const known = this.observations.some((o) => o.blockedBy === 'csp' && o.key === key);
      if (known) return;
      const directive = entry.directive ?? '';
      const kind: ObservedKind = directive.startsWith('script-src') ? 'script' : /^(frame|child)-src/.test(directive) ? 'iframe' : 'request';
      // No request exists to ask for its resource type; the directive that refused it says what it was.
      const resourceType = /^style-src/.test(directive) ? 'stylesheet' : /^font-src/.test(directive) ? 'font' : /^media-src/.test(directive) ? 'media' : /^img-src/.test(directive) ? 'image' : undefined;
      this.push({ kind, key, source: 'request', blockedBy: 'csp', ...(resourceType === undefined ? {} : { resourceType }) });
    }
  }

  private onRequestDone(): void {
    this.inflight = Math.max(0, this.inflight - 1);
    this.lastActivity = Date.now();
  }

  private onRequest(request: Request): void {
    this.inflight += 1;
    this.lastActivity = Date.now();
    const key = stripQuery(request.url());
    if (!key) return;
    if (request.method() === 'POST') this.posts.push({ url: request.url(), body: request.postData(), page: this.path, phase: this.phase });

    let frame: ReturnType<Request['frame']> | null = null;
    try {
      frame = request.frame();
    } catch {
      // service-worker and some navigation requests have no frame
    }
    let kind: ObservedKind;
    let initiator = frame;
    if (request.isNavigationRequest()) {
      // The audit's own top-level navigations are not artefacts; a frame's navigation is an iframe.
      if (!frame || frame.parentFrame() === null) return;
      kind = 'iframe';
      initiator = frame.parentFrame();
    } else {
      kind = request.resourceType() === 'script' ? 'script' : 'request';
    }
    // What a cross-origin iframe loads inside itself is that vendor's page, not this site's.
    while (initiator && initiator.parentFrame() !== null && originOf(initiator.url()) === null) initiator = initiator.parentFrame();
    if (initiator && initiator.parentFrame() !== null && originOf(initiator.url()) !== this.siteOrigin) return;

    this.byRequest.set(request, this.push({ kind, key, source: 'request', resourceType: request.resourceType() }));
  }

  /** Waits until no request has started or finished for `settleMs` (at most `timeoutMs`). */
  async settle(): Promise<void> {
    const deadline = Date.now() + this.config.timeoutMs;
    // Requests that never report completion (some beacons) must not hold the audit forever.
    const stuckAfter = Math.max(1500, this.config.settleMs * 4);
    for (;;) {
      const quiet = Date.now() - this.lastActivity;
      if (quiet >= this.config.settleMs && (this.inflight === 0 || quiet >= stuckAfter)) return;
      if (Date.now() >= deadline) return;
      await sleep(25);
    }
  }

  private async evaluateStable<T>(fn: () => T | Promise<T>): Promise<T | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.page.evaluate(fn);
      } catch {
        // The page navigated under us (e.g. it reloads after a withdrawal): wait and read again.
        await this.page.waitForLoadState('load').catch(() => undefined);
        await this.settle();
      }
    }
    return null;
  }

  /** Reads the browser's own view and records every cookie, storage key and database it holds. */
  async snapshot(): Promise<Snapshot> {
    const snapshot: Snapshot = new Set();
    const now = Date.now();
    for (const cookie of await this.context.cookies()) {
      const identity = `${cookie.name}|${cookie.domain}|${cookie.path}|${cookie.expires}`;
      if (!this.firstSeen.has(identity)) this.firstSeen.set(identity, now);
      const observed: ObservedCookie = {
        domain: cookie.domain,
        path: cookie.path,
        expires: cookie.expires,
        sameSite: cookie.sameSite,
        httpOnly: cookie.httpOnly,
        secure: cookie.secure,
        firstSeen: this.firstSeen.get(identity) as number,
      };
      this.push({ kind: 'cookie', key: cookie.name, source: 'cookie-jar', cookie: observed });
      snapshot.add(`cookie|${cookie.name}`);
    }

    const store = await this.evaluateStable(async () => {
      const keys = (read: () => Storage): string[] => {
        try {
          return Object.keys(read());
        } catch {
          return [];
        }
      };
      let databases: string[] = [];
      try {
        databases = (await indexedDB.databases()).map((db) => db.name ?? '').filter(Boolean);
      } catch {
        // IndexedDB unavailable
      }
      const guard = (window as unknown as { __ck_observed?: { kind: string; key: string; artefact: string | null; outcome: string }[] }).__ck_observed;
      return {
        // The guard's own text names its install marker, whether or not the browser ran it.
        guardPresent: Array.from(document.scripts).some((script) => !script.src && (script.textContent ?? '').includes('__ck_guard')),
        guardInstalled: typeof (window as unknown as { __ck_guard?: unknown }).__ck_guard === 'object' && (window as unknown as { __ck_guard?: unknown }).__ck_guard !== null,
        localStorage: keys(() => localStorage),
        sessionStorage: keys(() => sessionStorage),
        indexedDB: databases,
        blocked: Array.isArray(guard)
          ? guard.filter((o) => o.outcome === 'blocked').map((o) => ({ kind: o.kind, key: o.key, artefact: o.artefact }))
          : [],
      };
    });
    if (store) {
      this.guardStatus.push({
        page: this.path,
        phase: this.phase,
        present: store.guardPresent,
        installed: store.guardInstalled,
        inlineScriptBlocked: this.inlineBlocked.has(this.path),
      });
      for (const kind of ['localStorage', 'sessionStorage', 'indexedDB'] as const) {
        for (const key of store[kind]) {
          this.push({ kind, key, source: 'storage' });
          snapshot.add(`${kind}|${key}`);
        }
      }
      for (const blocked of store.blocked) {
        const known = this.guardBlocked.some((b) => b.kind === blocked.kind && b.key === blocked.key && b.phase === this.phase);
        if (!known) this.guardBlocked.push({ ...blocked, page: this.path, phase: this.phase });
      }
    }
    this.latest = snapshot;
    return snapshot;
  }

  /** Loads a page, lets it settle, runs the project's `exercise` step and takes a snapshot. */
  async visit(path: string): Promise<Snapshot> {
    const url = new URL(path, this.config.siteUrl);
    this.path = url.pathname;
    await this.page.goto(url.href, { waitUntil: 'load' });
    if (this.config.exercise) {
      await this.config.exercise(this.page, { path: this.path, phase: this.phase, granted: [...this.granted] });
    }
    await this.settle();
    return this.snapshot();
  }

  /** CookieConsent's consent cookie, parsed, or null when there is no (readable) cookie. */
  private async consentCookie(): Promise<{ categories?: unknown; consentId?: unknown } | null> {
    const cookies = await this.context.cookies(this.config.siteUrl);
    const cookie = cookies.find((c) => c.name === this.config.consentCookieName);
    if (!cookie) return null;
    try {
      const value: unknown = JSON.parse(decodeURIComponent(cookie.value));
      return typeof value === 'object' && value !== null ? (value as { categories?: unknown; consentId?: unknown }) : null;
    } catch {
      return null;
    }
  }

  /** The categories in CookieConsent's consent cookie, or null when there is no (readable) cookie. */
  async consentCategories(): Promise<string[] | null> {
    const value = await this.consentCookie();
    return value && Array.isArray(value.categories) ? value.categories.filter((c): c is string => typeof c === 'string') : null;
  }

  /** The `consentId` in CookieConsent's consent cookie, or null. */
  async consentId(): Promise<string | null> {
    const value = await this.consentCookie();
    return typeof value?.consentId === 'string' ? value.consentId : null;
  }

  /**
   * Waits for the consent cookie to say exactly `granted` among `consentCategories`.
   * Returns what the cookie held when the wait ended.
   */
  async waitForConsent(granted: readonly string[], consentCategories: readonly string[]): Promise<{ ok: boolean; actual: string[] | null }> {
    const deadline = Date.now() + this.config.timeoutMs;
    let actual: string[] | null = null;
    for (;;) {
      actual = await this.consentCategories();
      if (actual !== null) {
        const held = actual;
        if (consentCategories.every((category) => held.includes(category) === granted.includes(category))) return { ok: true, actual };
      }
      if (Date.now() >= deadline) return { ok: false, actual };
      await sleep(50);
    }
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => undefined);
  }
}
