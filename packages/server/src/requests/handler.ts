import type { EmailSender } from '../email.ts';
import type { SubjectReceiptStore } from '../store.ts';
import { hmacKeyBytes, subjectHasher } from '../subject.ts';
import { dueDate } from './dates.ts';
import { confirmationEmail, notificationEmail } from './emails.ts';
import { parseSubjectRequestManifest, type SubjectRequestManifest, type SubjectRequestPages, type SubjectRequestType } from './manifest.ts';
import type { SubjectRequestRecord, SubjectRequestStore } from './store.ts';
import { tokenSigner } from './token.ts';

/** The largest form body read, in bytes. A request with 2000 characters of details fits (form encoding triples non-ASCII at most for most scripts). */
export const MAX_SUBJECT_REQUEST_BYTES = 4096;
/** The longest email address accepted. */
export const MAX_EMAIL_LENGTH = 254;
/** The longest `details` accepted, in characters, after line breaks are counted as one. */
export const MAX_DETAILS_LENGTH = 2000;
/** The form field that catches automated submissions: filled in, nothing is stored and nothing is sent. */
export const HONEYPOT_FIELD = 'website';
/** At most one confirmation email per (normalised) email address in this window. */
export const CONFIRMATION_RATE_LIMIT_MS = 60 * 60 * 1000;
/** At most this many confirmation emails per hour in all, by default. */
export const DEFAULT_MAX_CONFIRMATIONS_PER_HOUR = 100;

/**
 * The address as the rate limit sees it: lowercased, without a "+tag" in the local part, so
 * "Ada+1@Example.org" and "ada@example.org" share one limit. Only for rate limiting; the
 * request keeps the address as typed.
 */
export function rateLimitAddress(email: string): string {
  const lower = email.toLowerCase();
  const at = lower.lastIndexOf('@');
  const local = lower.slice(0, at);
  const plus = local.indexOf('+');
  return `${plus === -1 ? local : local.slice(0, plus)}${lower.slice(at)}`;
}
/** How long a confirmation link is valid by default: 7 days. */
export const DEFAULT_CONFIRMATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** CookieConsent's cookie. */
export const DEFAULT_CONSENT_COOKIE = 'cc_cookie';

const FIELDS = new Set(['email', 'type', 'details', 'locale', HONEYPOT_FIELD]);
/** The one field of the POST the confirmation page sends. */
const CONFIRM_FIELD = 'confirm';
/** What a token can look like (`<id>.<expiry>.<base64url>`); anything else is not put into a page. */
const TOKEN_SHAPE = /^[0-9a-f]{32}\.[0-9]{1,12}\.[A-Za-z0-9_-]{43}$/;

/**
 * The email pattern of @consent-kit/schema (`EMAIL_PATTERN`), repeated here so that this
 * package depends on nothing at runtime: one "@", no spaces, quotes, angle brackets, commas or
 * line breaks, and a domain of dot-separated labels.
 */
const EMAIL = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const CONSENT_ID = /^[A-Za-z0-9-]{1,128}$/;

export type SubjectRequestErrorCode =
  | 'request/not-found'
  | 'request/method-not-allowed'
  | 'request/origin-missing'
  | 'request/origin-forbidden'
  | 'request/unsupported-media-type'
  | 'request/body-too-large'
  | 'request/invalid-form'
  | 'request/unexpected-fields'
  | 'request/invalid-email'
  | 'request/invalid-type'
  | 'request/details-too-long'
  | 'server/store-failed'
  | 'server/error';

/** The Workers `ExecutionContext` part the handler uses: work that may finish after the response. */
export interface WaitUntil {
  waitUntil(promise: Promise<unknown>): void;
}

export interface SubjectRequestHandlerOptions {
  /** Where requests are kept, e.g. `createD1SubjectRequestStore(env.DB)`. */
  store: SubjectRequestStore;
  /**
   * The HMAC key of the consent receipts (`RECEIPTS_HMAC_KEY`): the consent id of the browser's
   * cookie is hashed with it, so the request joins that browser's receipts. It also hashes the
   * email address and signs the confirmation links.
   */
  hmacKey: string | Uint8Array | undefined;
  /** The site's origins, exactly as browsers send them in `Origin`. */
  allowedOrigins: readonly string[];
  /** The `subject-requests.manifest.gen.json` that `consent-kit build` writes. Checked at once. */
  manifest: unknown;
  /** Sends the notification of every request to the manifest's `notify` mailbox. */
  notifySender: EmailSender;
  /** The From address of the emails, e.g. "Privacy requests <requests@example.com>". */
  from: string;
  /** Sends the confirmation link to the requester. Required when the manifest has `requesterEmail`. */
  requesterSender?: EmailSender;
  /** The From of the confirmation email. Default: `from`. */
  requesterFrom?: string;
  /** Counted (never read out) for the notification: how many receipts the browser's consent id matches. */
  receipts?: Pick<SubjectReceiptStore, 'listBySubject'>;
  /** The path the handler answers. Default: the manifest's endpoint. */
  path?: string;
  /**
   * The pages a GET of the path is answered with, per locale: the form, and the pages the
   * handler redirects to. Default: the manifest's generated pages. `false`: GET is answered 404
   * (the site serves the pages itself), except for a confirmation link, whose page (`confirm`,
   * a button that POSTs the token back) always comes from here or the manifest.
   */
  pages?: false | Readonly<Record<string, Partial<SubjectRequestPages>>>;
  /** Accept a POST without `Origin`. Default `false`: browsers send it with every form POST. */
  allowMissingOrigin?: boolean;
  /**
   * At most this many confirmation emails per hour in all, whatever the addresses: bounds what
   * anyone can make the site send to third parties. Default 100. Each address gets at most one an hour anyway.
   */
  maxConfirmationsPerHour?: number;
  /**
   * Called when the global cap refuses a confirmation email (the request is stored and notified;
   * only its confirmation email is not sent). Its argument holds no personal data. Default:
   * `console.warn`. Bound abuse per client with a Cloudflare rate-limiting rule in front of the
   * route: this package stores no IP address.
   */
  onConfirmationCapReached?: (info: { cap: number; windowMs: number }) => void;
  /** How long a confirmation link is valid, in ms. Default 7 days. */
  confirmationTtlMs?: number;
  /** Default "cc_cookie". */
  consentCookieName?: string;
  /** Default `() => new Date()`. */
  now?: () => Date;
  /** Called when the store fails (the request is answered 503). Default: `console.error`, without the request. */
  onStoreError?: (error: unknown) => void;
  /**
   * Called when an email is not accepted. The request is stored either way: a failed
   * notification leaves `notifiedAt` empty, and `remindDueRequests` lists it until it is closed.
   * Default: `console.error` with the request id, never the address.
   */
  onEmailError?: (error: unknown, context: { requestId: string; email: 'notification' | 'confirmation' }) => void;
}

/** Where the handler sends the browser: always relative to the path, never carrying input. */
export const LOCATIONS = {
  received: (path: string, id: string) => `${path}?request=${id}`,
  confirmed: (path: string) => `${path}?status=confirmed`,
  linkInvalid: (path: string) => `${path}?status=link-invalid`,
  confirm: (origin: string, path: string, token: string) => `${origin}${path}?confirm=${encodeURIComponent(token)}`,
} as const;

function randomId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The consent id in CookieConsent's cookie (`encodeURIComponent(JSON.stringify({…, consentId}))`), or `null`. */
export function consentIdFromCookie(header: string | null, name = DEFAULT_CONSENT_COOKIE): string | null {
  if (header === null) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1 || part.slice(0, separator).trim() !== name) continue;
    try {
      const value = JSON.parse(decodeURIComponent(part.slice(separator + 1).trim())) as unknown;
      const id = typeof value === 'object' && value !== null ? (value as { consentId?: unknown }).consentId : undefined;
      return typeof id === 'string' && CONSENT_ID.test(id) ? id : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** The best locale of `available` for an `Accept-Language` header, or `fallback`. */
function negotiate(header: string | null, available: readonly string[], fallback: string): string {
  if (header === null) return fallback;
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = Number(params.find((param) => param.trim().startsWith('q='))?.trim().slice(2) ?? '1');
      return { tag: tag.toLowerCase(), q: Number.isFinite(q) ? q : 0, index };
    })
    .filter((entry) => entry.tag !== '' && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const exact = available.find((locale) => locale.toLowerCase() === tag);
    if (exact !== undefined) return exact;
    const base = available.find((locale) => locale.toLowerCase().split('-')[0] === tag.split('-')[0]);
    if (base !== undefined) return base;
  }
  return fallback;
}

/**
 * Builds the receiving end of the request form: a Fetch API handler for one path.
 *
 * - `POST` (`application/x-www-form-urlencoded`, from the generated form, no script) with a
 *   same-origin `Origin`: the fields are checked, the consent id of the browser's `cc_cookie` is
 *   hashed with the receipts' key, the request is stored, and only then are the emails sent
 *   (the notification to `notify`, and the confirmation link if the manifest asks for one).
 *   The answer is `303 See Other` to `<path>?request=<id>`, the same whatever the request held;
 *   a filled-in honeypot gets the same answer and nothing is stored or sent.
 * - `GET <path>?confirm=<token>` (the link in the confirmation email) changes nothing: a valid
 *   link shows a page whose button POSTs the token back; an invalid one is sent on to
 *   `?status=link-invalid`. Only that POST, same-origin like the form, confirms an unconfirmed
 *   request, once, and answers `303` to `?status=confirmed` or `?status=link-invalid`.
 * - `GET <path>` (and the redirect targets): the pages, unless `pages: false`.
 *
 * With a Workers `ExecutionContext` as the second argument, the emails are sent after the
 * response (`waitUntil`), so that the answer takes the same time whatever happens next.
 * Nothing the request held is ever echoed: refusals carry an error code only.
 *
 * Throws at once on a missing or short key, a malformed manifest or origin, or a manifest
 * that asks for confirmation emails without a `requesterSender`.
 */
export function createSubjectRequestHandler(options: SubjectRequestHandlerOptions): (request: Request, context?: WaitUntil) => Promise<Response> {
  const keyBytes = hmacKeyBytes(options.hmacKey);
  const hash = subjectHasher(keyBytes);
  const tokens = tokenSigner(keyBytes);
  const manifest: SubjectRequestManifest = parseSubjectRequestManifest(options.manifest);
  const allowed = originSet(options.allowedOrigins);
  const path = options.path ?? manifest.endpoint;
  if (typeof options.from !== 'string' || !options.from.includes('@')) throw new Error('consent-kit: `from` must be the address the emails are sent from');
  const confirming = manifest.requesterEmail !== null;
  if (confirming && options.requesterSender === undefined) {
    throw new Error(`consent-kit: the manifest asks for a confirmation email to the requester (through "${manifest.requesterEmail?.processor}") but no requesterSender was given`);
  }
  const ttl = options.confirmationTtlMs ?? DEFAULT_CONFIRMATION_TTL_MS;
  const maxConfirmations = options.maxConfirmationsPerHour ?? DEFAULT_MAX_CONFIRMATIONS_PER_HOUR;
  if (!Number.isSafeInteger(maxConfirmations) || maxConfirmations < 1) throw new Error('consent-kit: maxConfirmationsPerHour must be a positive integer');
  const now = options.now ?? (() => new Date());
  const onStoreError = options.onStoreError ?? ((error: unknown) => console.error('consent-kit: storing a subject request failed', error));
  const onEmailError = options.onEmailError ?? ((error: unknown, context: { requestId: string; email: string }) => console.error(`consent-kit: the ${context.email} email of subject request ${context.requestId} was not sent`, error));
  const onCapReached =
    options.onConfirmationCapReached ?? ((info: { cap: number }) => console.warn(`consent-kit: the cap of ${info.cap} confirmation emails per hour was reached; a confirmation email was not sent`));
  const pages = options.pages === false ? undefined : (options.pages ?? Object.fromEntries(Object.entries(manifest.locales).map(([locale, entry]) => [locale, entry.pages])));
  const { store } = options;

  const headers = (extra: Record<string, string> = {}) => new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...extra });
  const refuse = (status: number, error: SubjectRequestErrorCode, extra: Record<string, string> = {}) =>
    new Response(`consent-kit: the request was not accepted (${error}).\n`, { status, headers: headers({ 'Content-Type': 'text/plain; charset=utf-8', ...extra }) });
  const redirect = (location: string) => new Response(null, { status: 303, headers: headers({ Location: location }) });

  const manifestPages = Object.fromEntries(Object.entries(manifest.locales).map(([locale, entry]) => [locale, entry.pages]));
  const page = (request: Request, which: keyof SubjectRequestPages, fillToken?: string): Response => {
    const source = which === 'confirm' ? { ...manifestPages, ...Object.fromEntries(Object.entries(pages ?? {}).filter(([, entry]) => entry.confirm !== undefined)) } : pages;
    const locales = Object.keys(source ?? {}).filter((locale) => source?.[locale]?.[which] !== undefined);
    const fallback = locales.includes(manifest.defaultLocale) ? manifest.defaultLocale : locales[0];
    if (fallback === undefined) return refuse(404, 'request/not-found');
    const locale = negotiate(request.headers.get('Accept-Language'), locales, fallback);
    const template = source?.[locale]?.[which] as string;
    const html = fillToken === undefined ? template : template.replaceAll('{token}', fillToken);
    return new Response(request.method === 'HEAD' ? null : html, {
      status: 200,
      headers: headers({
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': locale,
        Vary: 'Accept-Language',
        // The generated pages have no script and no inline style; a site's own stylesheet is allowed.
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      }),
    });
  };

  /** The emails of a stored request. Never throws: a failure is reported and the record kept. */
  const sendEmails = async (record: SubjectRequestRecord, origin: string, cookie: boolean): Promise<void> => {
    let receipts: number | null = null;
    if (record.subjectHash !== null && options.receipts !== undefined) {
      try {
        receipts = (await options.receipts.listBySubject(record.subjectHash)).length;
      } catch {
        receipts = null;
      }
    }
    try {
      const email = notificationEmail(manifest, record, { cookie, receipts });
      await options.notifySender.send({ to: manifest.notify, from: options.from, replyTo: email.replyTo, subject: email.subject, text: email.text });
      await store.markNotified(record.id, now().toISOString());
    } catch (error) {
      onEmailError(error, { requestId: record.id, email: 'notification' });
    }
    // RFC 2606 reserves .invalid: no email to it can arrive (the audit submits from there).
    if (!confirming || options.requesterSender === undefined || /\.invalid$/i.test(record.email)) return;
    try {
      const at = now();
      const slot = { at: at.toISOString(), windowStart: new Date(at.getTime() - CONFIRMATION_RATE_LIMIT_MS).toISOString() };
      // Reserved before sending, atomically, per address and then in all: concurrent requests
      // for one address send one email. When the global cap refuses, the address's reservation is
      // released, so that person can try again once the cap allows. The rate key is a keyed hash
      // (the receipts' key) of the normalised address, never the address.
      const rateKey = await hash(`consent-kit/confirmation-rate\n${rateLimitAddress(record.email)}`);
      if (!(await store.reserveConfirmationSlot(rateKey, { ...slot, cap: 1 }))) return;
      if (!(await store.reserveConfirmationSlot('*', { ...slot, cap: maxConfirmations }))) {
        await store.releaseConfirmationSlot(rateKey, slot.at);
        onCapReached({ cap: maxConfirmations, windowMs: CONFIRMATION_RATE_LIMIT_MS });
        return;
      }
      const token = await tokens.sign(record.id, new Date(at.getTime() + ttl));
      const email = confirmationEmail(manifest, record, LOCATIONS.confirm(origin, path, token), Math.round(ttl / (24 * 60 * 60 * 1000)));
      await options.requesterSender.send({ to: record.email, from: options.requesterFrom ?? options.from, subject: email.subject, text: email.text });
      await store.markConfirmationSent(record.id, at.toISOString());
    } catch (error) {
      onEmailError(error, { requestId: record.id, email: 'confirmation' });
    }
  };

  const submit = async (request: Request, context: WaitUntil | undefined): Promise<Response> => {
    const origin = request.headers.get('Origin');
    if (origin === null) {
      if (options.allowMissingOrigin !== true) return refuse(403, 'request/origin-missing');
    } else if (!allowed.has(origin)) {
      return refuse(403, 'request/origin-forbidden');
    }
    if (!isFormEncoded(request.headers.get('Content-Type'))) return refuse(415, 'request/unsupported-media-type');
    const bytes = await readAtMost(request, MAX_SUBJECT_REQUEST_BYTES);
    if (bytes === null) return refuse(413, 'request/body-too-large');
    let form: URLSearchParams;
    try {
      form = new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      return refuse(400, 'request/invalid-form');
    }
    const names = [...form.keys()];
    // The button of the confirmation page: same origin checked above, and nothing else in the form.
    if (names.includes(CONFIRM_FIELD)) return names.length === 1 ? confirm(form.get(CONFIRM_FIELD) as string) : refuse(400, 'request/unexpected-fields');
    if (names.some((name) => !FIELDS.has(name)) || new Set(names).size !== names.length) return refuse(400, 'request/unexpected-fields');

    const email = (form.get('email') ?? '').trim();
    if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) return refuse(400, 'request/invalid-email');
    const type = form.get('type') ?? '';
    if (!(manifest.types as readonly string[]).includes(type)) return refuse(400, 'request/invalid-type');
    const details = (form.get('details') ?? '').replace(/\r\n?/g, '\n').trim();
    if ([...details].length > MAX_DETAILS_LENGTH) return refuse(400, 'request/details-too-long');
    const locale = Object.hasOwn(manifest.locales, form.get('locale') ?? '') ? (form.get('locale') as string) : manifest.defaultLocale;

    const consentId = consentIdFromCookie(request.headers.get('Cookie'), options.consentCookieName);
    // The same hashing whatever the request holds, so a bot cannot tell the honeypot by timing.
    const [emailHash, subjectHash] = await Promise.all([hash(email.toLowerCase()), consentId === null ? hash('') : hash(consentId)]);
    const id = randomId();
    if ((form.get(HONEYPOT_FIELD) ?? '') !== '') return redirect(LOCATIONS.received(path, id));

    const receivedAt = now();
    const record: SubjectRequestRecord = {
      id,
      type: type as SubjectRequestType,
      email,
      emailHash,
      subjectHash: consentId === null ? null : subjectHash,
      details: details === '' ? null : details,
      locale,
      policyHash: manifest.policyHash,
      receivedAt: receivedAt.toISOString(),
      dueAt: dueDate(receivedAt).toISOString(),
      extendedDueAt: null,
      extensionReason: null,
      status: 'received',
      confirmedAt: null,
      closedAt: null,
      outcome: null,
      notifiedAt: null,
      confirmationSentAt: null,
    };
    // Stored first: without the record there is no request, and the visitor is told so. After
    // it, no failure loses the request (see sendEmails).
    try {
      await store.create(record);
    } catch (error) {
      onStoreError(error);
      return refuse(503, 'server/store-failed', { 'Retry-After': '60' });
    }
    const send = () => sendEmails(record, origin ?? new URL(request.url).origin, consentId !== null);
    // With waitUntil, nothing of the emails runs before the answer is on its way.
    if (context !== undefined) context.waitUntil(new Promise((resolve) => setTimeout(resolve, 0)).then(send));
    else await send();
    return redirect(LOCATIONS.received(path, id));
  };

  async function confirm(token: string): Promise<Response> {
    const id = await tokens.verify(token, now());
    if (id === null) return redirect(LOCATIONS.linkInvalid(path));
    try {
      return redirect((await store.confirm(id, now().toISOString())) ? LOCATIONS.confirmed(path) : LOCATIONS.linkInvalid(path));
    } catch (error) {
      onStoreError(error);
      return refuse(503, 'server/store-failed', { 'Retry-After': '60' });
    }
  }

  return async (request, context) => {
    try {
      const url = new URL(request.url);
      if (url.pathname !== path) return refuse(404, 'request/not-found');
      if (request.method === 'POST') return await submit(request, context);
      if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'request/method-not-allowed', { Allow: 'GET, HEAD, POST' });
      // Opening a confirmation link changes nothing (mail scanners and prefetchers open links):
      // a valid one shows a button that POSTs the token back, an invalid one the invalid-link page.
      const token = url.searchParams.get(CONFIRM_FIELD);
      if (token !== null) {
        const valid = TOKEN_SHAPE.test(token) && (await tokens.verify(token, now())) !== null;
        return valid ? page(request, 'confirm', token) : redirect(LOCATIONS.linkInvalid(path));
      }
      if (pages === undefined) return refuse(404, 'request/not-found');
      if (url.searchParams.has('request')) return page(request, 'received');
      const status = url.searchParams.get('status');
      if (status === 'confirmed') return page(request, 'confirmed');
      if (status === 'link-invalid') return page(request, 'linkInvalid');
      return page(request, 'form');
    } catch {
      return refuse(500, 'server/error');
    }
  };
}

function originSet(origins: readonly string[]): Set<string> {
  if (!Array.isArray(origins)) throw new Error('consent-kit: allowedOrigins must be an array of origins');
  for (const origin of origins) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(origin);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== origin) {
      throw new Error(`consent-kit: "${origin}" is not an origin; give it as a browser sends it, e.g. "https://www.example.com"`);
    }
  }
  return new Set(origins);
}

/** `application/x-www-form-urlencoded`, with no parameter other than a UTF-8 charset. */
function isFormEncoded(header: string | null): boolean {
  if (header === null) return false;
  const [type, ...parameters] = header.split(';').map((part) => part.trim().toLowerCase());
  if (type !== 'application/x-www-form-urlencoded') return false;
  return parameters.every((parameter) => parameter === '' || /^charset="?utf-8"?$/.test(parameter));
}

/** The body, or `null` once it exceeds `limit` bytes; reads the stream and stops at the limit. */
export async function readAtMost(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
