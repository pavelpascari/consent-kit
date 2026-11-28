import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  createMemoryReceiptStore,
  createMemorySubjectRequestStore,
  dueDate,
  eraseReceipts,
  findReceipts,
  parseSubjectRequestManifest,
  remindDueRequests,
  retentionCutoff,
  sweepClosedRequests,
  type StoredReceipt,
  type SubjectRequestRecord,
} from '../index.ts';
import { manifestOf, recordingSender, requestRegistry } from './testing.ts';

const NOW = new Date('2026-11-28T06:00:00.000Z');
const FROM = 'requests@example.com';

const record = (id: string, overrides: Partial<SubjectRequestRecord> = {}): SubjectRequestRecord => ({
  id: id.repeat(32),
  type: 'access',
  email: `${id}@example.org`,
  emailHash: 'e'.repeat(64),
  subjectHash: null,
  details: null,
  locale: 'en',
  policyHash: 'a'.repeat(64),
  receivedAt: '2026-11-01T10:00:00.000Z',
  dueAt: '2026-12-01T10:00:00.000Z',
  extendedDueAt: null,
  extensionReason: null,
  status: 'received',
  confirmedAt: null,
  closedAt: null,
  outcome: null,
  notifiedAt: '2026-11-01T10:00:01.000Z',
  confirmationSentAt: null,
  ...overrides,
});

describe('dates', () => {
  it.each([
    ['2026-01-15T08:00:00.000Z', '2026-02-15T08:00:00.000Z'],
    ['2026-01-31T08:00:00.000Z', '2026-02-28T08:00:00.000Z'],
    ['2028-01-31T08:00:00.000Z', '2028-02-29T08:00:00.000Z'],
    ['2026-12-31T23:59:59.000Z', '2027-01-31T23:59:59.000Z'],
    ['2026-03-31T00:00:00.000Z', '2026-04-30T00:00:00.000Z'],
  ])('a request received %s is due %s', (received, due) => {
    expect(dueDate(new Date(received)).toISOString()).toBe(due);
  });

  it('counts retention in days or calendar years', () => {
    expect(retentionCutoff('30d', NOW).toISOString()).toBe('2026-10-29T06:00:00.000Z');
    expect(retentionCutoff('3y', NOW).toISOString()).toBe('2023-11-28T06:00:00.000Z');
    expect(retentionCutoff('1y', new Date('2028-02-29T00:00:00.000Z')).toISOString()).toBe('2027-02-28T00:00:00.000Z');
    expect(() => retentionCutoff('3m', NOW)).toThrow(/retention/);
    expect(addMonths(new Date('2026-05-31T00:00:00.000Z'), -3).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });
});

describe('remindDueRequests', () => {
  it('sends nothing when no open request is due within the window', async () => {
    const store = createMemorySubjectRequestStore();
    await store.create(record('a', { dueAt: '2026-12-20T10:00:00.000Z' }));
    const sender = recordingSender();
    expect(await remindDueRequests({ store, sender, manifest: manifestOf(), from: FROM, now: NOW })).toEqual({ listed: [], sent: false });
    expect(sender.sent).toEqual([]);
  });

  it('lists the overdue, those due within 7 days, by their extended deadline, and those never notified, in one email', async () => {
    const store = createMemorySubjectRequestStore();
    await store.create(record('a', { receivedAt: '2026-10-20T10:00:00.000Z', dueAt: '2026-11-20T10:00:00.000Z' }));
    await store.create(record('b', { receivedAt: '2026-11-01T10:00:00.000Z', dueAt: '2026-12-01T10:00:00.000Z', type: 'erasure' }));
    await store.create(record('c', { receivedAt: '2026-11-02T10:00:00.000Z', dueAt: '2026-12-02T10:00:00.000Z', extendedDueAt: '2027-02-02T10:00:00.000Z', extensionReason: 'Complex.' }));
    await store.create(record('d', { receivedAt: '2026-11-27T10:00:00.000Z', dueAt: '2026-12-27T10:00:00.000Z', notifiedAt: null }));
    await store.create(record('e', { receivedAt: '2026-10-01T10:00:00.000Z', dueAt: '2026-11-01T10:00:00.000Z' }));
    await store.close('e'.repeat(32), { outcome: 'data sent', at: '2026-10-15T00:00:00.000Z' });
    const sender = recordingSender();
    const result = await remindDueRequests({ store, sender, manifest: manifestOf(), from: FROM, now: NOW });
    expect(result.sent).toBe(true);
    expect(result.listed.map((request) => request.id[0])).toEqual(['a', 'b', 'd']);
    expect(sender.sent).toHaveLength(1);
    const [email] = sender.sent;
    expect(email).toMatchObject({ to: 'privacy@example.com', from: FROM, subject: 'Data protection requests due: 3' });
    expect(email?.text).toContain('due within 7 days or overdue');
    expect(email?.text).toContain(`- ${'a'.repeat(32)} (Access (Art. 15 GDPR)) from a@example.org, received 2026-10-20, due 2026-11-20 (OVERDUE)`);
    expect(email?.text).toContain(`- ${'b'.repeat(32)} (Erasure (Art. 17 GDPR)) from b@example.org, received 2026-11-01, due 2026-12-01\n`);
    expect(email?.text).toMatch(new RegExp(`- ${'d'.repeat(32)} .* due 2026-12-27 \\(the notification of this request could not be sent`));
  });

  it('honours withinDays and a notify override', async () => {
    const store = createMemorySubjectRequestStore();
    await store.create(record('a', { dueAt: '2026-12-20T10:00:00.000Z' }));
    const sender = recordingSender();
    await remindDueRequests({ store, sender, manifest: manifestOf(), from: FROM, now: NOW, withinDays: 30, notify: 'dpo@example.com' });
    expect(sender.sent.map((email) => email.to)).toEqual(['dpo@example.com']);
  });

  it('rejects when the email cannot be sent, so the scheduled run fails visibly', async () => {
    const store = createMemorySubjectRequestStore();
    await store.create(record('a', { dueAt: '2026-11-29T10:00:00.000Z' }));
    const sender = recordingSender();
    sender.failing = true;
    await expect(remindDueRequests({ store, sender, manifest: manifestOf(), from: FROM, now: NOW })).rejects.toThrow(/down/);
  });
});

describe('sweepClosedRequests', () => {
  it('deletes the requests closed longer ago than the retention, and never an open one', async () => {
    const store = createMemorySubjectRequestStore();
    await store.create(record('a', { receivedAt: '2022-01-01T00:00:00.000Z', dueAt: '2022-02-01T00:00:00.000Z' }));
    await store.create(record('b'));
    await store.create(record('c', { receivedAt: '2020-01-01T00:00:00.000Z', dueAt: '2020-02-01T00:00:00.000Z' }));
    await store.close('a'.repeat(32), { outcome: 'erased', at: '2023-11-27T00:00:00.000Z' });
    await store.close('b'.repeat(32), { outcome: 'data sent', at: '2023-11-29T00:00:00.000Z' });
    const { retention } = parseSubjectRequestManifest(manifestOf(requestRegistry()));
    expect(retention).toBe('3y');
    expect(await sweepClosedRequests({ store, retention, now: NOW })).toBe(1);
    expect(store.requests.map((request) => request.id[0])).toEqual(['b', 'c']);
  });

  it('also forgets the confirmation rate-limit windows that have ended', async () => {
    const store = createMemorySubjectRequestStore();
    await store.reserveConfirmationSlot('e'.repeat(64), { at: '2026-11-28T04:00:00.000Z', windowStart: '2026-11-28T03:00:00.000Z', cap: 1 });
    await store.reserveConfirmationSlot('d'.repeat(64), { at: '2026-11-28T05:30:00.000Z', windowStart: '2026-11-28T04:30:00.000Z', cap: 1 });
    await sweepClosedRequests({ store, retention: '3y', now: NOW });
    expect(await store.deleteExpiredConfirmationSlots('2026-11-28T05:30:00.000Z')).toBe(1);
  });
});

describe('findReceipts and eraseReceipts', () => {
  const KEY = 'an example key, at least 32 bytes long, for tests only';
  const consentId = '4f9d3c1a-8b2e-4d6f-9a1c-3e5b7d9f1a2c';
  const subjectHash = createHmac('sha256', KEY).update(consentId).digest('hex');
  const receipt = (hash: string): StoredReceipt => ({ subjectHash: hash, event: 'first', accepted: [], rejected: [{ purpose: 'analytics', version: 1 }], policyHash: 'a'.repeat(64), revision: 1, clientTimestamp: NOW.toISOString(), receivedAt: NOW.toISOString() });

  it('find the receipts of a consent id (hashed with the key) or of a subject hash', async () => {
    const store = createMemoryReceiptStore();
    await store.append(receipt(subjectHash));
    await store.append(receipt('0'.repeat(64)));
    expect(await findReceipts(store, consentId, { hmacKey: KEY })).toEqual([receipt(subjectHash)]);
    expect(await findReceipts(store, subjectHash)).toEqual([receipt(subjectHash)]);
    await expect(findReceipts(store, consentId)).rejects.toThrow(/hmacKey/);
  });

  it('erase only that browser\'s receipts', async () => {
    const store = createMemoryReceiptStore();
    await store.append(receipt(subjectHash));
    await store.append(receipt(subjectHash));
    await store.append(receipt('0'.repeat(64)));
    expect(await eraseReceipts(store, consentId, { hmacKey: KEY })).toBe(2);
    expect(store.receipts.map((stored) => stored.subjectHash)).toEqual(['0'.repeat(64)]);
  });
});

describe('the manifest', () => {
  it('parses what consent-kit build writes, and refuses a broken one', () => {
    const manifest = manifestOf();
    expect(parseSubjectRequestManifest(manifest)).toMatchObject({ endpoint: '/privacy/requests', types: ['access', 'erasure'], defaultLocale: 'en' });
    const broken = structuredClone(manifest) as { locales: { en: { texts: { notification: { body?: string } } } } };
    delete broken.locales.en.texts.notification.body;
    expect(() => parseSubjectRequestManifest(broken)).toThrow(/notification\.body/);
    expect(() => parseSubjectRequestManifest({ ...(manifest as object), endpoint: 'https://forms.example.org/x' })).toThrow(/site-relative/);
    expect(() => parseSubjectRequestManifest({ ...(manifest as object), extra: 1 })).toThrow(/keys/);
  });
});
