import type { GuardManifest } from '@consent-kit/schema';

/** The four modes of spec section 6b. */
export type GuardMode = 'throw' | 'record' | 'report' | 'enforce';

export type GuardKind =
  | 'cookie'
  | 'localStorage'
  | 'sessionStorage'
  | 'indexedDB'
  | 'script'
  | 'iframe'
  /** Only with `observeNetwork: true`. Matched against `manifest.endpoints` for labelling; never blocked. */
  | 'network';

export type GuardReason =
  /** Declared and every required category (and the required service in each) accepted, or none required. */
  | 'ok'
  /** No manifest entry matches the key (and, for a script or iframe, it is not same-origin). */
  | 'undeclared'
  /**
   * A same-origin `<script src>` or `<iframe src>` that no manifest entry matches.
   * Allowed in every mode and never reported: the site's own code needs no declaration.
   */
  | 'first-party'
  /** Declared, but a required category is not accepted, or the required service is off in one of them. */
  | 'unconsented'
  /** A deletion (expiring cookie write, removeItem, cookieStore.delete). Always allowed. */
  | 'deletion'
  /** A network origin seen by the optional fetch/XHR/sendBeacon observation; see `declared`. */
  | 'observed'
  /** The guard itself failed. Blocked in every mode except `throw`, where it throws. */
  | 'internal-error';

export type GuardOutcome = 'allowed' | 'blocked' | 'thrown';

/** A service that is switched off inside a category that is itself accepted. */
export interface MissingService {
  category: string;
  service: string;
}

/** One decision. Every decision is recorded, including allowed ones. */
export interface GuardObservation {
  kind: GuardKind;
  /**
   * Cookie name, storage key, database name, the script/iframe URL without
   * query and hash, or (kind `network`) the request origin.
   */
  key: string;
  /** Id of the matched manifest entry, or null when nothing matched. */
  artefact: string | null;
  reason: GuardReason;
  outcome: GuardOutcome;
  /**
   * Required categories that were not accepted (reason `unconsented`; also on a
   * `network` observation of a declared endpoint, which is recorded but not blocked).
   */
  missing: string[];
  /**
   * The entry's required service, for each ACCEPTED category in which it is off.
   * Present only when non-empty. A category listed in `missing` is not repeated
   * here: in CookieConsent a rejected category has no accepted services.
   */
  missingServices?: MissingService[];
  /** Kind `network` only: whether the request matched an entry of `manifest.endpoints`. */
  declared?: boolean;
  mode: GuardMode;
  /** Epoch milliseconds. */
  ts: number;
  /** Message of the internal error (reason `internal-error`). */
  error?: string;
}

/** Thrown in `throw` mode. `name` is "ConsentGuardError"; `stack` points at the offending write. */
export interface GuardViolationError extends Error {
  kind: GuardKind;
  key: string;
  reason: GuardReason;
  artefact: string | null;
  missing: string[];
  /** As on the observation: the required service, per accepted category where it is off. */
  missingServices?: MissingService[];
  /** Ready-to-paste `privacy.registry.yaml` artefact entry. Present when `reason` is "undeclared". */
  registryEntry?: string;
}

export interface GuardOptions {
  manifest: GuardManifest;
  mode: GuardMode;
  /**
   * Category lookup, e.g. CookieConsent's `acceptedCategory`. Default: parse
   * CookieConsent's cookie on every check (its `categories` array), read through
   * the original `document.cookie` getter. Anything other than a literal `true`
   * (including a throw) counts as not accepted.
   */
  isAccepted?: (category: string) => boolean;
  /**
   * Service lookup for entries with a `service`, with the argument order of
   * CookieConsent's `acceptedService(service, category)`. Asked once per accepted
   * category of the entry; all must return a literal `true`. Default: the same
   * cookie's `services` field, `{ [category]: string[] }`; a missing or
   * malformed field means not accepted.
   *
   * The two lookups default independently. If you inject `isAccepted` because
   * consent does not live in CookieConsent's cookie, inject this too, or every
   * entry with a `service` stays blocked.
   */
  isServiceAccepted?: (service: string, category: string) => boolean;
  /**
   * Called for undeclared writes in `report` (sampled) and `enforce` mode,
   * and for internal errors in every mode. At most once per kind+key+reason.
   */
  report?: (observation: GuardObservation) => void;
  /** Defaults to the global `window`. */
  window?: Window;
  /** Reports are also sent here with the pre-patch `navigator.sendBeacon`. */
  reportUrl?: string;
  /**
   * Share of page loads that report, 0..1. Applies in `report` mode only
   * (`enforce` always reports). Default 1.
   */
  sampleRate?: number;
  /** Name of CookieConsent's consent cookie. Default "cc_cookie". */
  consentCookieName?: string;
  /**
   * Record the origins of fetch / XMLHttpRequest / sendBeacon calls, labelled
   * declared or undeclared against `manifest.endpoints`. Never blocks. Default false.
   */
  observeNetwork?: boolean;
}

/** `window.__ck_guard`, set once the guard has installed. Its absence means no guard is running. */
export interface GuardMarker {
  mode: GuardMode;
}

export interface GuardHandle {
  /** Restores every patched descriptor and method, disconnects the observer and removes `window.__ck_guard`. */
  uninstall(): void;
  /** Every decision so far. In `record` mode this is the same array as `window.__ck_observed`. */
  observed: GuardObservation[];
}

export interface InlineGuardOptions {
  manifest: GuardManifest;
  mode: GuardMode;
  reportUrl?: string;
  sampleRate?: number;
  consentCookieName?: string;
  observeNetwork?: boolean;
}
