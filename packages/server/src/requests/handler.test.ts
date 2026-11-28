import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  CONFIRMATION_RATE_LIMIT_MS,
  consentIdFromCookie,
  createMemoryReceiptStore,
  createMemorySubjectRequestStore,
  createReceiptHandler,
  createSubjectRequestHandler,
  MAX_SUBJECT_REQUEST_BYTES,
  type SubjectRequestHandlerOptions,
  type SubjectRequestStore,
} from '../index.ts';
import { receiptManifest } from '@consent-kit/compiler';
import { confirmingRegistry, manifestOf, recordingSender, requestRegistry } from './testing.ts';

const KEY = 'an example key, at least 32 bytes long, for tests only';
const SITE = 'https://www.example.com';
const NOW = new Date('2026-01-31T10:00:00.000Z');
const CONSENT_ID = '4f9d3c1a-8b2e-4d6f-9a1c-3e5b7d9f1a2c';
const hmac = (value: string) => createHmac('sha256', KEY).update(value).digest('hex');
const cookie = (consentId = CONSENT_ID) => `theme=dark; cc_cookie=${encodeURIComponent(JSON.stringify({ categories: ['necessary'], consentId, revision: 1 }))}`;

function setup(overrides: Partial<SubjectRequestHandlerOptions> = {}, registry = requestRegistry()) {
  const store = createMemorySubjectRequestStore();
  const notify = recordingSender();
  const requester = recordingSender();
  const receipts = createMemoryReceiptStore();
  let clock = NOW;
  const handler = createSubjectRequestHandler({
    store,
    hmacKey: KEY,
    allowedOrigins: [SITE],
    manifest: manifestOf(registry),
    notifySender: notify,
    from: 'Privacy requests <requests@example.com>',
    requesterSender: requester,
    receipts,
    now: () => clock,
    onStoreError: () => undefined,
    onEmailError: () => undefined,
    onConfirmationCapReached: () => undefined,
    ...overrides,
  });
  return { store, notify, requester, receipts, handler, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

const FORM = { locale: 'en', email: 'Ada@Example.org', type: 'access', details: 'My account is "ada".', website: '' };

function post(fields: Record<string, string> | string = FORM, init: { origin?: string | null; contentType?: string | null; cookie?: string; path?: string } = {}): Request {
  const headers = new Headers();
  const origin = init.origin === undefined ? SITE : init.origin;
  if (origin !== null) headers.set('Origin', origin);
  const contentType = init.contentType === undefined ? 'application/x-www-form-urlencoded' : init.contentType;
  if (contentType !== null) headers.set('Content-Type', contentType);
  if (init.cookie !== undefined) headers.set('Cookie', init.cookie);
  return new Request(`${SITE}${init.path ?? '/privacy/requests'}`, { method: 'POST', headers, body: typeof fields === 'string' ? fields : new URLSearchParams(fields).toString() });
}

const get = (query = '', headers: Record<string, string> = {}) => new Request(`${SITE}/privacy/requests${query}`, { headers });

async function answer(response: Promise<Response>) {
  const settled = await response;
  return { status: settled.status, location: settled.headers.get('Location'), body: await settled.text(), headers: settled.headers };
}

describe('a request from the form', () => {
  it('is stored, notified and answered 303 to a page carrying only the request id', async () => {
    const { store, notify, handler } = setup();
    const { status, location, body } = await answer(handler(post(FORM, { cookie: cookie() })));
    expect(status).toBe(303);
    expect(body).toBe('');
    const [request] = store.requests;
    expect(location).toBe(`/privacy/requests?request=${request?.id}`);
    expect(request).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{32}$/),
      type: 'access',
      email: 'Ada@Example.org',
      emailHash: hmac('ada@example.org'),
      subjectHash: hmac(CONSENT_ID),
      details: 'My account is "ada".',
      locale: 'en',
      policyHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      receivedAt: '2026-01-31T10:00:00.000Z',
      // One calendar month later; February has no 31st.
      dueAt: '2026-02-28T10:00:00.000Z',
      extendedDueAt: null,
      extensionReason: null,
      status: 'received',
      confirmedAt: null,
      closedAt: null,
      outcome: null,
      notifiedAt: '2026-01-31T10:00:00.000Z',
      confirmationSentAt: null,
    });
    expect(notify.sent).toHaveLength(1);
  });

  it('stores nothing about the browser: no address, agent or header', async () => {
    const { store, handler } = setup();
    const request = post(FORM, { cookie: cookie() });
    request.headers.set('User-Agent', 'Mozilla/5.0 (Example) Chrome/140');
    request.headers.set('X-Forwarded-For', '203.0.113.7');
    request.headers.set('CF-Connecting-IP', '203.0.113.7');
    await handler(request);
    const stored = JSON.stringify(store.requests);
    expect(stored).not.toContain('203.0.113.7');
    expect(stored).not.toMatch(/Mozilla|Chrome/);
    expect(stored).not.toContain(CONSENT_ID);
    expect(stored).not.toContain('theme');
  });

  it('ties the request to the receipts of the same browser: the same hash, with the same key', async () => {
    const { store, handler, receipts } = setup();
    const registry = requestRegistry();
    const manifest = receiptManifest(registry, { revision: 1 });
    const [policy] = manifest?.policies ?? [];
    const receiptHandler = createReceiptHandler({ store: receipts, hmacKey: KEY, allowedOrigins: [SITE], manifest, now: () => NOW });
    const consentPurposes = Object.entries(policy?.consentPurposes ?? {}).map(([purpose, version]) => ({ purpose, version }));
    const receipt = { consentId: CONSENT_ID, event: 'first', accepted: consentPurposes, rejected: [], policyHash: policy?.policyHash, revision: policy?.revision, timestamp: NOW.toISOString() };
    const sent = await receiptHandler(new Request(`${SITE}${manifest?.endpoint}`, { method: 'POST', headers: { Origin: SITE, 'Content-Type': 'text/plain' }, body: JSON.stringify(receipt) }));
    expect(sent.status).toBe(204);

    await handler(post(FORM, { cookie: cookie() }));
    expect(store.requests[0]?.subjectHash).toBe(receipts.receipts[0]?.subjectHash);
  });

  it('without the consent cookie, or with one that is not CookieConsent\'s, has no subject hash', async () => {
    const { store, handler } = setup();
    await handler(post(FORM));
    await handler(post(FORM, { cookie: 'cc_cookie=not-json' }));
    await handler(post(FORM, { cookie: `cc_cookie=${encodeURIComponent(JSON.stringify({ consentId: '<script>' }))}` }));
    expect(store.requests.map((request) => request.subjectHash)).toEqual([null, null, null]);
  });

  it('normalises the details and keeps empty ones as null; an unknown locale falls back to the default', async () => {
    const { store, handler } = setup();
    await handler(post({ ...FORM, details: '  line one\r\nline two  ', locale: 'fr' }));
    await handler(post({ ...FORM, details: '   ' }));
    expect(store.requests.map((request) => [request.details, request.locale])).toEqual([
      ['line one\nline two', 'en'],
      [null, 'en'],
    ]);
  });

  it('accepts a German form and remembers its locale', async () => {
    const { store, handler } = setup();
    await handler(post({ ...FORM, locale: 'de', type: 'erasure' }));
    expect(store.requests[0]).toMatchObject({ locale: 'de', type: 'erasure' });
  });

  it('accepts an address on a reserved test domain like any other', async () => {
    const { store, handler } = setup();
    expect((await handler(post({ ...FORM, email: 'audit@consent-kit.invalid' }))).status).toBe(303);
    expect(store.requests).toHaveLength(1);
  });
});

describe('refusals', () => {
  it.each([
    ['a missing Origin', post(FORM, { origin: null }), 403, 'request/origin-missing'],
    ['a foreign Origin', post(FORM, { origin: 'https://evil.example' }), 403, 'request/origin-forbidden'],
    ['JSON', post(JSON.stringify(FORM), { contentType: 'application/json' }), 415, 'request/unsupported-media-type'],
    ['multipart', post(FORM, { contentType: 'multipart/form-data; boundary=x' }), 415, 'request/unsupported-media-type'],
    ['an oversized body', post({ ...FORM, details: 'x'.repeat(MAX_SUBJECT_REQUEST_BYTES) }), 413, 'request/body-too-large'],
    ['an unknown field', post({ ...FORM, ip: '203.0.113.7' }), 400, 'request/unexpected-fields'],
    ['a repeated field', post('email=a%40b.example&email=c%40d.example&type=access'), 400, 'request/unexpected-fields'],
    ['no email', post({ ...FORM, email: '' }), 400, 'request/invalid-email'],
    ['a malformed email', post({ ...FORM, email: 'ada@' }), 400, 'request/invalid-email'],
    ['an email with a line break', post({ ...FORM, email: 'ada@example.org\nBcc: x@y.example' }), 400, 'request/invalid-email'],
    ['a long email', post({ ...FORM, email: `${'a'.repeat(250)}@example.org` }), 400, 'request/invalid-email'],
    ['an unknown type', post({ ...FORM, type: 'rectification' }), 400, 'request/invalid-type'],
    ['long details', post({ ...FORM, details: 'x'.repeat(2001) }), 400, 'request/details-too-long'],
    ['invalid UTF-8', post('email=%FF%FE&type=access'), 400, 'request/invalid-email'],
  ])('refuses %s, stores nothing, sends nothing and echoes nothing', async (_, request, status, code) => {
    const { store, notify, handler } = setup();
    const response = await answer(handler(request));
    expect([response.status, response.body]).toEqual([status, `consent-kit: the request was not accepted (${code}).\n`]);
    expect(store.requests).toEqual([]);
    expect(notify.sent).toEqual([]);
  });

  it('answers other paths 404 and other methods 405', async () => {
    const { handler } = setup();
    expect((await handler(post(FORM, { path: '/privacy/requests/x' }))).status).toBe(404);
    const put = await handler(new Request(`${SITE}/privacy/requests`, { method: 'PUT', body: 'x' }));
    expect([put.status, put.headers.get('Allow')]).toEqual([405, 'GET, HEAD, POST']);
  });

  it('refuses to start without a key, a valid manifest, a sender for the confirmations, or a from address', () => {
    const base = { store: createMemorySubjectRequestStore(), allowedOrigins: [SITE], notifySender: recordingSender(), from: 'requests@example.com' };
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: undefined, manifest: manifestOf() })).toThrow(/key/);
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: 'short', manifest: manifestOf() })).toThrow(/32/);
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: KEY, manifest: { manifestVersion: 1 } })).toThrow(/manifest/);
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: KEY, manifest: manifestOf(confirmingRegistry()) })).toThrow(/requesterSender/);
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: KEY, manifest: manifestOf(), from: 'nobody' })).toThrow(/from/);
    expect(() => createSubjectRequestHandler({ ...base, hmacKey: KEY, manifest: manifestOf(), allowedOrigins: ['https://www.example.com/'] })).toThrow(/origin/);
  });
});

describe('the honeypot', () => {
  it('gets the same answer as a real request, and nothing is stored or sent', async () => {
    const { store, notify, handler } = setup();
    const caught = await answer(handler(post({ ...FORM, website: 'https://spam.example' })));
    const real = await answer(handler(post(FORM)));
    expect(store.requests).toHaveLength(1);
    expect(notify.sent).toHaveLength(1);
    expect(caught.status).toBe(real.status);
    expect(caught.location).toMatch(/^\/privacy\/requests\?request=[0-9a-f]{32}$/);
    expect([...caught.headers.keys()].sort()).toEqual([...real.headers.keys()].sort());
  });
});

describe('no enumeration', () => {
  it('answers alike whether the address asked before, the cookie matches receipts, or nothing is known', async () => {
    const { handler, receipts } = setup({}, confirmingRegistry());
    await receipts.append({ subjectHash: hmac(CONSENT_ID), event: 'first', accepted: [], rejected: [], policyHash: 'a'.repeat(64), revision: 1, clientTimestamp: NOW.toISOString(), receivedAt: NOW.toISOString() });
    const shape = (response: Awaited<ReturnType<typeof answer>>) => ({ status: response.status, location: response.location?.replace(/[0-9a-f]{32}$/, 'ID'), body: response.body, headers: [...response.headers.entries()].filter(([name]) => name !== 'location') });
    const first = shape(await answer(handler(post(FORM, { cookie: cookie() }))));
    const again = shape(await answer(handler(post(FORM, { cookie: cookie() }))));
    const stranger = shape(await answer(handler(post({ ...FORM, email: 'someone@else.example' }))));
    expect(again).toEqual(first);
    expect(stranger).toEqual(first);
  });

  it('with waitUntil, answers before any email is sent', async () => {
    const pending: Promise<unknown>[] = [];
    const log: string[] = [];
    const notify = recordingSender(log);
    const { handler, store } = setup({ notifySender: notify });
    const response = await handler(post(FORM), { waitUntil: (promise) => pending.push(promise) });
    log.push(`answered ${response.status}`);
    await Promise.all(pending);
    expect(log).toEqual(['answered 303', 'send privacy@example.com']);
    expect(store.requests[0]?.notifiedAt).not.toBeNull();
  });
});

describe('the notification', () => {
  it('goes to notify with Reply-To the requester, the facts of the request and the checklist, and no receipt contents', async () => {
    const { handler, notify, receipts, store } = setup();
    for (const event of ['first', 'change'] as const) {
      await receipts.append({ subjectHash: hmac(CONSENT_ID), event, accepted: [{ purpose: 'analytics', version: 7 }], rejected: [], policyHash: 'c'.repeat(64), revision: 1, clientTimestamp: NOW.toISOString(), receivedAt: NOW.toISOString() });
    }
    await handler(post(FORM, { cookie: cookie() }));
    const [email] = notify.sent;
    const id = store.requests[0]?.id as string;
    expect(email).toMatchObject({ to: 'privacy@example.com', from: 'Privacy requests <requests@example.com>', replyTo: 'Ada@Example.org', subject: `Data protection request ${id}: Access (Art. 15 GDPR)` });
    expect(email?.text).toContain('Type: Access (Art. 15 GDPR)\nFrom: Ada@Example.org\n');
    expect(email?.text).toContain(`Request id: ${id}\nReceived: 2026-01-31T10:00:00.000Z\nAnswer due by: 2026-02-28`);
    expect(email?.text).toContain('Consent cookie: sent; it matches 2 stored consent receipt(s)');
    expect(email?.text).toContain('Details given:\nMy account is "ada".');
    expect(email?.text).toContain('Checklist for an access request (Art. 15 GDPR)');
    expect(email?.text).not.toContain('c'.repeat(64));
    expect(email?.text).not.toContain('"version"');
  });

  it('says when the browser sent no consent cookie', async () => {
    const { handler, notify } = setup();
    await handler(post(FORM));
    expect(notify.sent[0]?.text).toContain('Consent cookie: not sent (no consent receipts can be tied to this request)');
  });

  it('carries the erasure checklist for an erasure request', async () => {
    const { handler, notify } = setup();
    await handler(post({ ...FORM, type: 'erasure' }));
    expect(notify.sent[0]?.text).toContain('Checklist for an erasure request (Art. 17 GDPR)');
  });
});

describe('failures', () => {
  it('a store failure is a 503: the visitor knows the request was not received, and no email goes out', async () => {
    const failing: SubjectRequestStore = { ...createMemorySubjectRequestStore(), create: () => Promise.reject(new Error('D1 is down')) };
    const onStoreError = vi.fn();
    const { handler, notify } = setup({ store: failing, onStoreError });
    const response = await answer(handler(post(FORM)));
    expect([response.status, response.headers.get('Retry-After')]).toEqual([503, '60']);
    expect(response.body).toContain('server/store-failed');
    expect(notify.sent).toEqual([]);
    expect(onStoreError).toHaveBeenCalledOnce();
  });

  it('stores before it sends', async () => {
    const log: string[] = [];
    const memory = createMemorySubjectRequestStore();
    const store: SubjectRequestStore = { ...memory, create: async (record) => (log.push('create'), memory.create(record)) };
    const { handler } = setup({ store, notifySender: recordingSender(log) });
    await handler(post(FORM));
    expect(log).toEqual(['create', 'send privacy@example.com']);
  });

  it('a failed notification keeps the request, answers 303, reports it with the id only, and leaves it un-notified for the reminder', async () => {
    const notify = recordingSender();
    notify.failing = true;
    const onEmailError = vi.fn();
    const { handler, store } = setup({ notifySender: notify, onEmailError });
    const response = await answer(handler(post(FORM)));
    expect(response.status).toBe(303);
    expect(store.requests).toHaveLength(1);
    expect(store.requests[0]?.notifiedAt).toBeNull();
    expect(onEmailError).toHaveBeenCalledWith(expect.any(Error), { requestId: store.requests[0]?.id, email: 'notification' });
  });
});

describe('the confirmation link', () => {
  const linkOf = (text: string | undefined) => /https:\/\/www\.example\.com\/privacy\/requests\?confirm=\S+/.exec(text ?? '')?.[0] as string;

  it('is emailed to the requester, in the locale of the form, valid for 7 days', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post({ ...FORM, locale: 'de' }));
    const [email] = requester.sent;
    expect(email).toMatchObject({ to: 'Ada@Example.org', from: 'Privacy requests <requests@example.com>', subject: 'Bitte bestätigen Sie Ihren Datenschutzantrag' });
    expect(email?.text).toContain('innerhalb von 7 Tagen');
    expect(linkOf(email?.text)).toBeTruthy();
    expect(store.requests[0]?.confirmationSentAt).toBe(NOW.toISOString());
  });

  const tokenOf = (link: string) => new URL(link).searchParams.get('confirm') as string;
  const confirmPost = (token: string, origin: string | null = SITE, extra: Record<string, string> = {}) => post({ confirm: token, ...extra }, { origin });

  it('opened with GET, shows a page with a same-origin POST button carrying the token, and changes nothing', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    const link = linkOf(requester.sent[0]?.text);
    const shown = await answer(handler(new Request(link)));
    expect([shown.status, shown.headers.get('Content-Type')]).toEqual([200, 'text/html; charset=utf-8']);
    expect(shown.body).toContain('<form class="ck-subject-request-confirm" method="post" action="/privacy/requests">');
    expect(shown.body).toContain(`<input type="hidden" name="confirm" value="${tokenOf(link)}">`);
    expect(shown.body).toMatch(/<button type="submit">[^<]+<\/button>/);
    expect(shown.body).not.toMatch(/<script|\sstyle=|\son[a-z]+=/i);
    // A mail scanner or prefetcher opening the link twice confirms nothing.
    await handler(new Request(link));
    expect(store.requests[0]).toMatchObject({ status: 'received', confirmedAt: null });
  });

  it('confirms the request with the POST, once: a second POST with the same token is refused', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    const token = tokenOf(linkOf(requester.sent[0]?.text));
    expect((await answer(handler(confirmPost(token)))).location).toBe('/privacy/requests?status=confirmed');
    expect(store.requests[0]).toMatchObject({ status: 'confirmed', confirmedAt: NOW.toISOString() });
    expect((await answer(handler(confirmPost(token)))).location).toBe('/privacy/requests?status=link-invalid');
  });

  it('refuses a confirming POST from another origin, without one, or with other fields, and changes nothing', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    const token = tokenOf(linkOf(requester.sent[0]?.text));
    expect((await handler(confirmPost(token, 'https://evil.example'))).status).toBe(403);
    expect((await handler(confirmPost(token, null))).status).toBe(403);
    expect((await handler(confirmPost(token, SITE, { email: 'x@y.example' }))).status).toBe(400);
    expect(store.requests[0]?.status).toBe('received');
  });

  it('sends an invalid link opened with GET to the invalid-link page, without showing a button', async () => {
    const { handler } = setup({}, confirmingRegistry());
    expect((await answer(handler(get('?confirm=garbage')))).location).toBe('/privacy/requests?status=link-invalid');
  });

  it('expires', async () => {
    const { handler, requester, store, tick } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    tick(7 * 24 * 60 * 60 * 1000 + 1000);
    expect((await answer(handler(confirmPost(tokenOf(linkOf(requester.sent[0]?.text)))))).location).toBe('/privacy/requests?status=link-invalid');
    expect(store.requests[0]?.status).toBe('received');
  });

  it('cannot be forged or altered', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    const token = tokenOf(linkOf(requester.sent[0]?.text));
    const [id, expires, signature] = token.split('.') as [string, string, string];
    const tries = [`${id}.${Number(expires) + 86400}.${signature}`, `${'0'.repeat(32)}.${expires}.${signature}`, `${id}.${expires}.${signature.slice(0, -2)}AA`, 'garbage', ''];
    for (const forged of tries) {
      expect((await answer(handler(confirmPost(forged)))).location, forged).toBe('/privacy/requests?status=link-invalid');
    }
    expect(store.requests[0]?.status).toBe('received');
  });

  it('goes out at most once an hour per address, whatever its case', async () => {
    const { handler, requester, tick } = setup({}, confirmingRegistry());
    await handler(post(FORM));
    tick(CONFIRMATION_RATE_LIMIT_MS - 1000);
    await handler(post({ ...FORM, email: 'ada@example.org' }));
    expect(requester.sent).toHaveLength(1);
    tick(2000);
    await handler(post(FORM));
    expect(requester.sent).toHaveLength(2);
    await handler(post({ ...FORM, email: 'someone@else.example' }));
    expect(requester.sent).toHaveLength(3);
  });

  it('goes out once for N concurrent submissions of the same address: the slot is reserved atomically', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    const responses = await Promise.all(Array.from({ length: 8 }, () => handler(post(FORM))));
    expect(responses.map((response) => response.status)).toEqual(Array(8).fill(303));
    expect(store.requests).toHaveLength(8);
    expect(requester.sent).toHaveLength(1);
  });

  it('rate-limits by the address without case or a +tag, and still stores the address as typed', async () => {
    const { handler, requester, store } = setup({}, confirmingRegistry());
    await handler(post({ ...FORM, email: 'Ada+one@Example.org' }));
    await handler(post({ ...FORM, email: 'ada+two@example.ORG' }));
    await handler(post({ ...FORM, email: 'ada@example.org' }));
    expect(requester.sent).toHaveLength(1);
    expect(store.requests.map((request) => request.email)).toEqual(['Ada+one@Example.org', 'ada+two@example.ORG', 'ada@example.org']);
  });

  it('stops at the global cap of confirmation emails per hour, then resumes', async () => {
    const { handler, requester, tick } = setup({ maxConfirmationsPerHour: 3 }, confirmingRegistry());
    for (let index = 0; index < 5; index += 1) await handler(post({ ...FORM, email: `person${index}@example.org` }));
    expect(requester.sent).toHaveLength(3);
    tick(CONFIRMATION_RATE_LIMIT_MS + 1000);
    await handler(post({ ...FORM, email: 'later@example.org' }));
    expect(requester.sent).toHaveLength(4);
  });

  it('when the global cap refuses, leaves the address free to retry once the cap allows, and says so without personal data', async () => {
    const onConfirmationCapReached = vi.fn();
    const { handler, requester, tick } = setup({ maxConfirmationsPerHour: 1, onConfirmationCapReached }, confirmingRegistry());
    await handler(post({ ...FORM, email: 'first@example.org' }));
    tick(10 * 60 * 1000);
    await handler(post({ ...FORM, email: 'second@example.org' }));
    expect(requester.sent.map((email) => email.to)).toEqual(['first@example.org']);
    expect(onConfirmationCapReached).toHaveBeenCalledExactlyOnceWith({ cap: 1, windowMs: CONFIRMATION_RATE_LIMIT_MS });
    // The global window has ended; the address's own hour (from the refused attempt) has not.
    tick(51 * 60 * 1000 + 1000);
    await handler(post({ ...FORM, email: 'second@example.org' }));
    expect(requester.sent.map((email) => email.to)).toEqual(['first@example.org', 'second@example.org']);
  });

  it('is not sent to a reserved .invalid domain, such as the audit\'s test address', async () => {
    const { handler, requester, notify } = setup({}, confirmingRegistry());
    await handler(post({ ...FORM, email: 'audit-x@consent-kit.invalid' }));
    expect(requester.sent).toEqual([]);
    expect(notify.sent).toHaveLength(1);
  });

  it('is not sent when the manifest asks for none', async () => {
    const { handler, requester, notify } = setup();
    await handler(post(FORM));
    expect(requester.sent).toEqual([]);
    expect(notify.sent[0]?.text).toContain('Confirmed by the requester: not asked');
  });
});

describe('the pages', () => {
  it('serves the form, the received page, the confirmed and the invalid-link page, by Accept-Language', async () => {
    const { handler } = setup();
    const form = await answer(handler(get()));
    expect([form.status, form.headers.get('Content-Type'), form.headers.get('Content-Language')]).toEqual([200, 'text/html; charset=utf-8', 'en']);
    expect(form.body).toContain('<form class="ck-subject-request" method="post" action="/privacy/requests"');
    expect(form.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect((await answer(handler(get('', { 'Accept-Language': 'de-AT,de;q=0.9,en;q=0.5' })))).body).toContain('lang="de"');
    expect((await answer(handler(get('?request=0123')))).body).toContain('Request received');
    expect((await answer(handler(get('?status=confirmed')))).body).toContain('Request confirmed');
    expect((await answer(handler(get('?status=link-invalid')))).body).toContain('This link is no longer valid');
  });

  it('shows the received page for any id, so it says nothing about which requests exist', async () => {
    const { handler } = setup();
    expect((await answer(handler(get(`?request=${'f'.repeat(32)}`)))).body).toEqual((await answer(handler(get('?request=nonsense')))).body);
  });

  it('answers GET 404 with pages: false, but still handles a confirmation link', async () => {
    const { handler, requester } = setup({ pages: false }, confirmingRegistry());
    expect((await handler(get())).status).toBe(404);
    expect((await answer(handler(get('?confirm=x')))).location).toBe('/privacy/requests?status=link-invalid');
    await handler(post(FORM));
    const link = /https:\/\/\S+\?confirm=\S+/.exec(requester.sent[0]?.text ?? '')?.[0] as string;
    const shown = await answer(handler(new Request(link)));
    expect([shown.status, shown.body.includes('name="confirm"')]).toEqual([200, true]);
  });
});

describe('consentIdFromCookie', () => {
  it('reads CookieConsent\'s cookie among others, and nothing else', () => {
    expect(consentIdFromCookie(cookie())).toBe(CONSENT_ID);
    expect(consentIdFromCookie('cc_cookie_x=1; a=b')).toBeNull();
    expect(consentIdFromCookie(null)).toBeNull();
    expect(consentIdFromCookie(`my_consent=${encodeURIComponent(JSON.stringify({ consentId: 'abc' }))}`, 'my_consent')).toBe('abc');
  });
});
