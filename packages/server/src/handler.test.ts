import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryReceiptStore, createReceiptHandler, MAX_RECEIPT_BYTES, type ReceiptHandlerOptions, type ReceiptStore } from './index.ts';

const KEY = 'k'.repeat(32);
const SITE = 'https://www.example.com';
const NOW = new Date('2026-11-28T10:00:00.000Z');
const HASH = 'a'.repeat(64);
const OLD_HASH = 'b'.repeat(64);
const MANIFEST = {
  manifestVersion: 1,
  endpoint: '/consent-receipts',
  policies: [
    { policyHash: HASH, revision: 2, consentPurposes: { analytics: 2, media: 1 }, otherPurposes: ['essential'], supersededAt: null },
    { policyHash: OLD_HASH, revision: 1, consentPurposes: { analytics: 1, media: 1 }, otherPurposes: ['essential'], supersededAt: '2026-11-01T00:00:00.000Z' },
  ],
};
const RECEIPT = {
  consentId: '0b6a3f5e-3c55-4c8e-9a43-6a2b1f0e9d11',
  event: 'first',
  accepted: [{ purpose: 'analytics', version: 2 }],
  rejected: [{ purpose: 'media', version: 1 }],
  policyHash: HASH,
  revision: 2,
  timestamp: '2026-11-28T09:59:58.123Z',
};

function setup(overrides: Partial<ReceiptHandlerOptions> = {}) {
  const store = createMemoryReceiptStore();
  const handler = createReceiptHandler({ store, hmacKey: KEY, allowedOrigins: [SITE], manifest: MANIFEST, now: () => NOW, ...overrides });
  return { store, handler };
}

function post(body: unknown, init: { origin?: string | null; contentType?: string | null; path?: string; method?: string } = {}): Request {
  const headers = new Headers();
  const origin = init.origin === undefined ? SITE : init.origin;
  if (origin !== null) headers.set('Origin', origin);
  const contentType = init.contentType === undefined ? 'text/plain;charset=UTF-8' : init.contentType;
  if (contentType !== null) headers.set('Content-Type', contentType);
  const method = init.method ?? 'POST';
  return new Request(`https://receipts.example.com${init.path ?? '/consent-receipts'}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function answer(handler: (request: Request) => Promise<Response>, request: Request) {
  const response = await handler(request);
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, error: text === '' ? undefined : (JSON.parse(text) as { error: string }).error };
}

describe('a valid receipt', () => {
  it('is stored with the hashed consent id, the purposes, the policy, both times, and is answered 204 with no body', async () => {
    const { store, handler } = setup();
    const { status, text } = await answer(handler, post(RECEIPT));
    expect(status).toBe(204);
    expect(text).toBe('');
    expect(store.receipts).toEqual([
      {
        subjectHash: createHmac('sha256', KEY).update(RECEIPT.consentId).digest('hex'),
        event: 'first',
        accepted: [{ purpose: 'analytics', version: 2 }],
        rejected: [{ purpose: 'media', version: 1 }],
        policyHash: HASH,
        revision: 2,
        clientTimestamp: RECEIPT.timestamp,
        receivedAt: NOW.toISOString(),
      },
    ]);
    expect(JSON.stringify(store.receipts)).not.toContain(RECEIPT.consentId);
  });

  it('stores nothing from the request beyond the receipt: no IP, user agent, URL or headers', async () => {
    const { store, handler } = setup();
    const request = post(RECEIPT);
    request.headers.set('User-Agent', 'Mozilla/5.0 (secret-agent)');
    request.headers.set('CF-Connecting-IP', '203.0.113.7');
    await answer(handler, request);
    const stored = JSON.stringify(store.receipts);
    for (const leak of ['secret-agent', '203.0.113.7', 'receipts.example.com', SITE]) expect(stored).not.toContain(leak);
    expect(Object.keys(store.receipts[0] ?? {}).sort()).toEqual(['accepted', 'clientTimestamp', 'event', 'policyHash', 'receivedAt', 'rejected', 'revision', 'subjectHash']);
  });

  it('gives the same subject hash for the same consent id, and another for another id or key', async () => {
    const { store, handler } = setup();
    await handler(post(RECEIPT));
    await handler(post({ ...RECEIPT, event: 'change' }));
    await handler(post({ ...RECEIPT, consentId: 'another-id' }));
    const other = setup({ hmacKey: 'z'.repeat(32) });
    await other.handler(post(RECEIPT));
    const [first, change, another] = store.receipts.map((receipt) => receipt.subjectHash);
    expect(change).toBe(first);
    expect(another).not.toBe(first);
    expect(other.store.receipts[0]?.subjectHash).not.toBe(first);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is accepted in any order of purposes, as application/json, and stored sorted', async () => {
    const { store, handler } = setup();
    const receipt = { ...RECEIPT, accepted: [{ purpose: 'media', version: 1 }, { purpose: 'analytics', version: 2 }], rejected: [] };
    expect((await answer(handler, post(receipt, { contentType: 'application/json' }))).status).toBe(204);
    expect(store.receipts[0]?.accepted.map((p) => p.purpose)).toEqual(['analytics', 'media']);
  });

  it('is accepted for the released policy the manifest still lists, with that policy’s versions', async () => {
    const { store, handler } = setup();
    const old = { ...RECEIPT, policyHash: OLD_HASH, revision: 1, accepted: [{ purpose: 'analytics', version: 1 }] };
    expect((await answer(handler, post(old))).status).toBe(204);
    expect(store.receipts[0]?.policyHash).toBe(OLD_HASH);
    // The current version under the old hash is a contradiction, not a newer decision.
    expect((await answer(handler, post({ ...old, accepted: [{ purpose: 'analytics', version: 2 }] }))).error).toBe('receipt/version-mismatch');
  });

  it('is accepted from several manifests at once', async () => {
    const older = { manifestVersion: 1, endpoint: '/consent-receipts', policies: [{ policyHash: 'c'.repeat(64), revision: 1, consentPurposes: { analytics: 1 }, otherPurposes: [], supersededAt: '2026-10-01T00:00:00.000Z' }] };
    const { handler } = setup({ manifest: [MANIFEST, older] });
    const receipt = { ...RECEIPT, policyHash: 'c'.repeat(64), revision: 1, accepted: [{ purpose: 'analytics', version: 1 }], rejected: [] };
    expect((await answer(handler, post(receipt))).status).toBe(204);
    expect((await answer(handler, post(RECEIPT))).status).toBe(204);
  });
});

describe('a request that is not a receipt', () => {
  it('is a 404 on another path and a 405 with Allow for another method', async () => {
    const { store, handler } = setup();
    expect(await answer(handler, post(RECEIPT, { path: '/other' }))).toMatchObject({ status: 404, error: 'request/not-found' });
    const get = await answer(handler, post(RECEIPT, { method: 'GET' }));
    expect(get).toMatchObject({ status: 405, error: 'request/method-not-allowed' });
    expect(get.headers.get('Allow')).toBe('POST');
    expect((await answer(handler, post(RECEIPT, { method: 'PUT' }))).status).toBe(405);
    expect((await answer(handler, post(RECEIPT, { method: 'OPTIONS' }))).status).toBe(405);
    expect(store.receipts).toEqual([]);
  });

  it('answers on the path given instead of the manifest’s', async () => {
    const { handler } = setup({ path: '/api/receipts' });
    expect((await answer(handler, post(RECEIPT, { path: '/api/receipts' }))).status).toBe(204);
    expect((await answer(handler, post(RECEIPT))).status).toBe(404);
  });

  it('takes the path of an https endpoint', async () => {
    const { handler } = setup({ manifest: { ...MANIFEST, endpoint: 'https://receipts.example.com/v1/receipts' } });
    expect((await answer(handler, post(RECEIPT, { path: '/v1/receipts' }))).status).toBe(204);
  });
});

describe('the Origin check', () => {
  it('refuses an origin that is not allowed, and the literal "null"', async () => {
    const { store, handler } = setup();
    expect(await answer(handler, post(RECEIPT, { origin: 'https://evil.example' }))).toMatchObject({ status: 403, error: 'request/origin-forbidden' });
    expect(await answer(handler, post(RECEIPT, { origin: 'null' }))).toMatchObject({ status: 403, error: 'request/origin-forbidden' });
    expect(await answer(handler, post(RECEIPT, { origin: `${SITE}.evil.example` }))).toMatchObject({ status: 403 });
    expect(store.receipts).toEqual([]);
  });

  it('refuses a request without Origin, unless told to accept it', async () => {
    expect(await answer(setup().handler, post(RECEIPT, { origin: null }))).toMatchObject({ status: 403, error: 'request/origin-missing' });
    expect((await answer(setup({ allowMissingOrigin: true }).handler, post(RECEIPT, { origin: null }))).status).toBe(204);
  });

  it('lets an allowed origin read the answer, on success and on error, and nobody else', async () => {
    const { handler } = setup();
    const ok = await answer(handler, post(RECEIPT));
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect(ok.headers.get('Vary')).toBe('Origin');
    expect(ok.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect((await answer(handler, post({}))).headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    const forbidden = await answer(handler, post(RECEIPT, { origin: 'https://evil.example' }));
    expect(forbidden.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('refuses to start with an allowed origin that is not an origin', () => {
    for (const origin of ['https://www.example.com/', 'www.example.com', 'https://www.example.com/path', 'ftp://example.com', 'null']) {
      expect(() => setup({ allowedOrigins: [origin] }), origin).toThrow(/is not an origin/);
    }
  });
});

describe('the body', () => {
  it('must be text/plain or application/json in UTF-8', async () => {
    const { handler } = setup();
    // A string body would make Request add text/plain itself.
    const untyped = new Request('https://receipts.example.com/consent-receipts', { method: 'POST', headers: { Origin: SITE }, body: new TextEncoder().encode(JSON.stringify(RECEIPT)) });
    expect(await answer(handler, untyped)).toMatchObject({ status: 415, error: 'request/unsupported-media-type' });
    for (const contentType of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/plain; charset=iso-8859-1', 'text/html']) {
      expect(await answer(handler, post(RECEIPT, { contentType })), String(contentType)).toMatchObject({ status: 415, error: 'request/unsupported-media-type' });
    }
    expect((await answer(handler, post(RECEIPT, { contentType: 'Text/Plain; Charset="utf-8"' }))).status).toBe(204);
  });

  it('is refused above the size cap, however Content-Length is set, and accepted at the cap', async () => {
    const { store, handler } = setup();
    const padded = (size: number) => {
      const text = JSON.stringify(RECEIPT);
      return `${text}${' '.repeat(size - text.length)}`;
    };
    expect((await answer(handler, post(padded(MAX_RECEIPT_BYTES)))).status).toBe(204);
    expect(await answer(handler, post(padded(MAX_RECEIPT_BYTES + 1)))).toMatchObject({ status: 413, error: 'request/body-too-large' });

    // A streamed body with no Content-Length, and one that claims to be small.
    const chunks = (count: number) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < count; i++) controller.enqueue(new Uint8Array(1024).fill(0x20));
          controller.close();
        },
      });
    const streamed = new Request('https://receipts.example.com/consent-receipts', {
      method: 'POST',
      headers: { Origin: SITE, 'Content-Type': 'text/plain' },
      body: chunks(64),
      duplex: 'half',
    } as RequestInit);
    expect((await answer(handler, streamed)).status).toBe(413);
    const lying = new Request('https://receipts.example.com/consent-receipts', {
      method: 'POST',
      headers: { Origin: SITE, 'Content-Type': 'text/plain', 'Content-Length': '10' },
      body: chunks(8),
      duplex: 'half',
    } as RequestInit);
    expect((await answer(handler, lying)).status).toBe(413);
    expect(store.receipts).toHaveLength(1);
  });

  it('must be JSON in valid UTF-8', async () => {
    const { handler } = setup();
    for (const body of ['', '{', 'consentId=1', '{"consentId":"x",}']) {
      expect(await answer(handler, post(body)), body).toMatchObject({ status: 400, error: 'request/invalid-json' });
    }
    const invalidUtf8 = new Request('https://receipts.example.com/consent-receipts', {
      method: 'POST',
      headers: { Origin: SITE, 'Content-Type': 'text/plain' },
      body: new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d]),
    });
    expect((await answer(handler, invalidUtf8)).error).toBe('request/invalid-json');
  });

  it('is never echoed back', async () => {
    const { handler } = setup();
    const marker = 'echo-me-not-1234';
    const answers = await Promise.all([
      answer(handler, post({ ...RECEIPT, consentId: `${marker}!` })),
      answer(handler, post({ ...RECEIPT, [marker]: 1 })),
      answer(handler, post({ ...RECEIPT, accepted: [{ purpose: marker, version: 1 }] })),
      answer(handler, post(`{"${marker}"`)),
    ]);
    for (const { text, status } of answers) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(text).not.toContain(marker);
      expect(text).toMatch(/^\{"error":"[a-z]+\/[a-z-]+"\}$/);
    }
  });
});

describe('the receipt', () => {
  const refusal = async (body: unknown) => {
    const { store, handler } = setup();
    const { status, error } = await answer(handler, post(body));
    expect(store.receipts).toEqual([]);
    return [status, error];
  };
  const without = (key: keyof typeof RECEIPT) => Object.fromEntries(Object.entries(RECEIPT).filter(([k]) => k !== key));

  it('has exactly its seven fields', async () => {
    expect(await refusal({ ...RECEIPT, ip: '203.0.113.7' })).toEqual([400, 'receipt/unexpected-fields']);
    expect(await refusal(without('timestamp'))).toEqual([400, 'receipt/unexpected-fields']);
    expect(await refusal([RECEIPT])).toEqual([400, 'receipt/unexpected-fields']);
    expect(await refusal('"a string"')).toEqual([400, 'receipt/unexpected-fields']);
    expect(await refusal(`{${JSON.stringify(RECEIPT).slice(1, -1)},"__proto__":{}}`)).toEqual([400, 'receipt/unexpected-fields']);
  });

  it('checks the type and format of every field', async () => {
    expect(await refusal({ ...RECEIPT, consentId: '' })).toEqual([400, 'receipt/invalid-consent-id']);
    expect(await refusal({ ...RECEIPT, consentId: 'has space' })).toEqual([400, 'receipt/invalid-consent-id']);
    expect(await refusal({ ...RECEIPT, consentId: 'x'.repeat(129) })).toEqual([400, 'receipt/invalid-consent-id']);
    expect(await refusal({ ...RECEIPT, consentId: 7 })).toEqual([400, 'receipt/invalid-consent-id']);
    expect(await refusal({ ...RECEIPT, event: 'withdraw' })).toEqual([400, 'receipt/invalid-event']);
    expect(await refusal({ ...RECEIPT, accepted: 'analytics' })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, accepted: ['analytics'] })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, accepted: [{ purpose: 'analytics' }] })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, accepted: [{ purpose: 'analytics', version: 2, granted: true }] })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, accepted: [{ purpose: 'analytics', version: 1.5 }] })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, rejected: [{ purpose: 'media', version: 0 }] })).toEqual([400, 'receipt/invalid-purposes']);
    expect(await refusal({ ...RECEIPT, policyHash: HASH.toUpperCase() })).toEqual([400, 'receipt/invalid-policy-hash']);
    expect(await refusal({ ...RECEIPT, revision: '2' })).toEqual([400, 'receipt/invalid-revision']);
    expect(await refusal({ ...RECEIPT, revision: -1 })).toEqual([400, 'receipt/invalid-revision']);
  });

  it('carries the timestamp exactly as toISOString writes it, for a date that exists', async () => {
    for (const timestamp of ['2026-11-28T09:59:58Z', '2026-11-28T09:59:58.123+00:00', '2026-11-28 09:59:58.123Z', 'yesterday', 1764323998123, '2026-02-30T09:59:58.123Z']) {
      expect(await refusal({ ...RECEIPT, timestamp }), String(timestamp)).toEqual([400, 'receipt/invalid-timestamp']);
    }
  });

  it('is refused when its clock is more than a day off the server’s, and kept as the client’s claim within it', async () => {
    const hours = (h: number) => new Date(NOW.getTime() + h * 3600_000).toISOString();
    expect(await refusal({ ...RECEIPT, timestamp: hours(24.01) })).toEqual([422, 'receipt/timestamp-out-of-range']);
    expect(await refusal({ ...RECEIPT, timestamp: hours(-24.01) })).toEqual([422, 'receipt/timestamp-out-of-range']);
    expect(await refusal({ ...RECEIPT, timestamp: '1970-01-01T00:00:00.000Z' })).toEqual([422, 'receipt/timestamp-out-of-range']);
    const { store, handler } = setup();
    expect((await answer(handler, post({ ...RECEIPT, timestamp: hours(-23) }))).status).toBe(204);
    expect(store.receipts[0]).toMatchObject({ clientTimestamp: hours(-23), receivedAt: NOW.toISOString() });
    const lenient = setup({ maxClockSkewMs: Number.POSITIVE_INFINITY });
    expect((await answer(lenient.handler, post({ ...RECEIPT, timestamp: '2001-01-01T00:00:00.000Z' }))).status).toBe(204);
  });

  it('names a policy of the manifest, with its revision', async () => {
    expect(await refusal({ ...RECEIPT, policyHash: 'd'.repeat(64) })).toEqual([422, 'receipt/unknown-policy']);
    expect(await refusal({ ...RECEIPT, revision: 3 })).toEqual([422, 'receipt/revision-mismatch']);
  });

  it('names only the consent purposes of that policy, each once, at its version', async () => {
    expect(await refusal({ ...RECEIPT, rejected: [...RECEIPT.rejected, { purpose: 'ads', version: 1 }] })).toEqual([422, 'receipt/unknown-purpose']);
    expect(await refusal({ ...RECEIPT, rejected: [...RECEIPT.rejected, { purpose: '__proto__', version: 1 }] })).toEqual([422, 'receipt/unknown-purpose']);
    expect(await refusal({ ...RECEIPT, accepted: [...RECEIPT.accepted, { purpose: 'essential', version: 1 }] })).toEqual([422, 'receipt/not-consent-purpose']);
    expect(await refusal({ ...RECEIPT, accepted: [{ purpose: 'analytics', version: 1 }] })).toEqual([422, 'receipt/version-mismatch']);
    expect(await refusal({ ...RECEIPT, accepted: [{ purpose: 'analytics', version: 3 }] })).toEqual([422, 'receipt/version-mismatch']);
    expect(await refusal({ ...RECEIPT, accepted: [...RECEIPT.accepted, ...RECEIPT.accepted] })).toEqual([400, 'receipt/duplicate-purpose']);
    expect(await refusal({ ...RECEIPT, rejected: [...RECEIPT.rejected, { purpose: 'analytics', version: 2 }] })).toEqual([400, 'receipt/conflicting-purpose']);
    expect(await refusal({ ...RECEIPT, rejected: [] })).toEqual([422, 'receipt/missing-purpose']);
    expect(await refusal({ ...RECEIPT, accepted: [], rejected: [] })).toEqual([422, 'receipt/missing-purpose']);
  });
});

describe('storage', () => {
  it('answers 503 and reports the failure, without the receipt, when the store fails', async () => {
    const failing: ReceiptStore = { append: () => Promise.reject(new Error('D1_ERROR: database is locked')) };
    const onStoreError = vi.fn();
    const { handler } = setup({ store: failing, onStoreError });
    expect(await answer(handler, post(RECEIPT))).toMatchObject({ status: 503, error: 'server/store-failed' });
    expect(onStoreError).toHaveBeenCalledOnce();
    expect(JSON.stringify(onStoreError.mock.calls)).not.toContain(RECEIPT.consentId);
  });
});

describe('configuration', () => {
  it('refuses to start without an HMAC key, or with one shorter than 32 bytes', () => {
    for (const hmacKey of [undefined, '', 'k'.repeat(31), new Uint8Array(31)]) {
      expect(() => setup({ hmacKey }), String(hmacKey)).toThrow(/HMAC key/);
    }
    // Counted in UTF-8 bytes: eleven three-byte characters are 33 bytes.
    expect(() => setup({ hmacKey: '€'.repeat(11) })).not.toThrow();
    expect(() => setup({ hmacKey: new Uint8Array(32) })).not.toThrow();
  });

  it('refuses a malformed manifest, and manifests that disagree', () => {
    expect(() => setup({ manifest: undefined })).toThrow(/invalid receipt manifest/);
    expect(() => setup({ manifest: { ...MANIFEST, manifestVersion: 2 } })).toThrow(/manifestVersion/);
    expect(() => setup({ manifest: { ...MANIFEST, policies: [] } })).toThrow(/policies/);
    expect(() => setup({ manifest: [] })).toThrow(/no receipt manifest/);
    const disagreeing = { ...MANIFEST, policies: [{ ...MANIFEST.policies[0], consentPurposes: { analytics: 9, media: 1 } }] };
    expect(() => setup({ manifest: [MANIFEST, disagreeing] })).toThrow(/disagree/);
    expect(() => setup({ manifest: { ...MANIFEST, policies: [{ ...MANIFEST.policies[1], supersededAt: 'last week' }] } })).toThrow(/supersededAt/);
    expect(() => setup({ manifest: [MANIFEST, { ...MANIFEST, endpoint: '/elsewhere' }] })).toThrow(/different endpoints/);
    expect(() => setup({ manifest: [MANIFEST, { ...MANIFEST, endpoint: '/elsewhere' }], path: '/consent-receipts' })).not.toThrow();
  });
});

describe('released policies', () => {
  const at = (iso: string) => ({ ...RECEIPT, timestamp: iso });

  it('takes the latest replacement time when manifests list the same policy, and accepts duplicates that agree', async () => {
    // An older build's manifest still saw OLD_HASH as live; the newer one knows when it was replaced.
    const older = { ...MANIFEST, policies: [{ ...MANIFEST.policies[1], supersededAt: null }] };
    const old = { ...RECEIPT, policyHash: OLD_HASH, revision: 1, accepted: [{ purpose: 'analytics', version: 1 }] };
    const bounded = { maxSupersededAgeMs: 24 * 3600_000 };
    expect((await answer(setup({ manifest: [MANIFEST, older], ...bounded }).handler, post(old))).status).toBe(204);
    expect((await answer(setup({ manifest: [MANIFEST, MANIFEST], ...bounded }).handler, post(old))).error).toBe('receipt/policy-superseded');
    const twice = { ...MANIFEST, policies: [...MANIFEST.policies, MANIFEST.policies[1]] };
    expect((await answer(setup({ manifest: twice }).handler, post(old))).status).toBe(204);
  });

  it('accepts a policy however long ago it was replaced, unless told to bound it', async () => {
    const old = { ...RECEIPT, policyHash: OLD_HASH, revision: 1, accepted: [{ purpose: 'analytics', version: 1 }] };
    // OLD_HASH was replaced on 2026-11-01, 27 days before NOW.
    expect((await answer(setup().handler, post(old))).status).toBe(204);
    expect((await answer(setup({ maxSupersededAgeMs: 28 * 86400_000 }).handler, post(old))).status).toBe(204);
    const { store, handler } = setup({ maxSupersededAgeMs: 26 * 86400_000 });
    expect(await answer(handler, post(old))).toMatchObject({ status: 422, error: 'receipt/policy-superseded' });
    expect(store.receipts).toEqual([]);
    // A policy that is not replaced is never too old.
    expect((await answer(handler, post(at(RECEIPT.timestamp)))).status).toBe(204);
  });

  it('refuses a non-negative bound only', () => {
    expect(() => setup({ maxSupersededAgeMs: -1 })).toThrow(/maxSupersededAgeMs/);
  });
});
