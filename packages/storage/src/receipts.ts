/**
 * Consent receipts: the proof of each decision a visitor makes in the banner.
 *
 * The generated CookieConsent module (`cookieconsent.config.gen.ts`) calls
 * `installConsentReceipts` when the registry declares `receipts.endpoint`. It listens for
 * CookieConsent's own window events, `cc:onFirstConsent` and `cc:onChange`, which fire
 * for the same decisions as the `onFirstConsent` and `onChange` callbacks, whatever
 * callbacks the site passes to `CookieConsent.run`. So a site that overrides `onChange`
 * still sends its receipts.
 *
 * Under Global Privacy Control CookieConsent records the refusal without a decision and
 * fires neither event, so no receipt is sent for such a visitor.
 */

/** What the build knows, written into the generated module. */
export interface ReceiptSettings {
  /** Site-relative path or https URL that receives the POST. */
  readonly endpoint: string;
  /** `policySnapshot(registry).hash` of the build: the version printed on the generated documents. */
  readonly policyHash: string;
  /** CookieConsent's revision of the build. */
  readonly revision: number;
  /** Every consent purpose (CookieConsent category) id, with its version. */
  readonly purposes: Readonly<Record<string, number>>;
}

export interface ReceiptPurpose {
  purpose: string;
  version: number;
}

/**
 * The JSON body of one receipt. Nothing else is sent: no user agent, no page URL, no
 * cookie contents beyond `consentId`. The endpoint must hash `consentId` before storing it.
 */
export interface ConsentReceipt {
  /** CookieConsent's random id of this browser's consent (`cookie.consentId`). */
  consentId: string;
  /** `first`: the first decision (`onFirstConsent`); `change`: a later one (`onChange`). */
  event: 'first' | 'change';
  /** Consent purposes switched on, sorted by id. */
  accepted: ReceiptPurpose[];
  /** Consent purposes switched off, sorted by id. */
  rejected: ReceiptPurpose[];
  policyHash: string;
  revision: number;
  /** ISO 8601, from the browser's clock, when the decision was made. */
  timestamp: string;
}

export interface ReceiptTransport {
  navigator?: Pick<Navigator, 'sendBeacon'>;
  fetch?: typeof fetch;
}

export interface ReceiptEnvironment extends ReceiptTransport {
  /** Where CookieConsent dispatches its events. Default: the global `window`; `undefined` installs nothing. */
  window?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  now?: () => Date;
}

export interface ReceiptsHandle {
  uninstall(): void;
}

const EVENTS = { 'cc:onFirstConsent': 'first', 'cc:onChange': 'change' } as const;
const INSTALLED = Symbol.for('consent-kit.receipts');
const CONTENT_TYPE = 'text/plain;charset=UTF-8';

/** The receipt for one decision, or `null` when the consent cookie carries no `consentId`. */
export function consentReceipt(event: ConsentReceipt['event'], cookie: unknown, settings: ReceiptSettings, now: Date = new Date()): ConsentReceipt | null {
  if (typeof cookie !== 'object' || cookie === null) return null;
  const { consentId, categories } = cookie as { consentId?: unknown; categories?: unknown };
  if (typeof consentId !== 'string' || consentId === '') return null;
  const granted = new Set(Array.isArray(categories) ? categories : []);
  const accepted: ReceiptPurpose[] = [];
  const rejected: ReceiptPurpose[] = [];
  for (const purpose of Object.keys(settings.purposes).sort()) {
    (granted.has(purpose) ? accepted : rejected).push({ purpose, version: settings.purposes[purpose] as number });
  }
  return {
    consentId,
    event,
    accepted,
    rejected,
    policyHash: settings.policyHash,
    revision: settings.revision,
    timestamp: now.toISOString(),
  };
}

/**
 * POSTs one receipt: `navigator.sendBeacon` first, which survives the page unloading (a
 * withdrawal often reloads it), otherwise `fetch` with `keepalive`. The body is the JSON
 * text, sent as `text/plain;charset=UTF-8`, a type that needs no CORS preflight. No
 * retries. Never throws; returns whether a request was handed to the browser.
 */
export function sendConsentReceipt(endpoint: string, receipt: ConsentReceipt, transport: ReceiptTransport = {}): boolean {
  const body = JSON.stringify(receipt);
  const nav = transport.navigator ?? (globalThis as { navigator?: Pick<Navigator, 'sendBeacon'> }).navigator;
  try {
    if (nav && typeof nav.sendBeacon === 'function' && nav.sendBeacon(endpoint, body) === true) return true;
  } catch {
    // fall through to fetch
  }
  const send = transport.fetch ?? (globalThis as { fetch?: typeof fetch }).fetch;
  if (typeof send !== 'function') return false;
  try {
    void Promise.resolve(send(endpoint, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': CONTENT_TYPE } })).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends a receipt for every decision CookieConsent reports. Installs once per window; a
 * second call while the first is installed returns a handle that does nothing. Never
 * throws into the page.
 */
export function installConsentReceipts(settings: ReceiptSettings, environment: ReceiptEnvironment = {}): ReceiptsHandle {
  const win = 'window' in environment ? environment.window : (globalThis as { window?: ReceiptEnvironment['window'] }).window;
  const noop: ReceiptsHandle = { uninstall: () => undefined };
  if (!win || typeof win.addEventListener !== 'function') return noop;
  const marked = win as unknown as Record<symbol, unknown>;
  if (marked[INSTALLED]) return noop;

  const now = environment.now ?? (() => new Date());
  const listeners = (Object.keys(EVENTS) as (keyof typeof EVENTS)[]).map((type) => {
    const listener = (event: Event) => {
      try {
        const detail = (event as CustomEvent<{ cookie?: unknown } | null>).detail;
        const receipt = consentReceipt(EVENTS[type], detail?.cookie, settings, now());
        if (receipt !== null) sendConsentReceipt(settings.endpoint, receipt, environment);
      } catch {
        // A receipt must never break the page's consent flow.
      }
    };
    win.addEventListener(type, listener);
    return { type, listener };
  });
  marked[INSTALLED] = true;
  return {
    uninstall() {
      for (const { type, listener } of listeners) win.removeEventListener(type, listener);
      delete marked[INSTALLED];
    },
  };
}
