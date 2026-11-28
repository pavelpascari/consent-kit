import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createD1ReceiptStore,
  createD1SubjectRequestStore,
  createMemorySubjectRequestStore,
  SUBJECT_REQUESTS_TABLE,
  type D1DatabaseLike,
  type SubjectRequestRecord,
  type SubjectRequestStore,
} from '../index.ts';

// The real D1 runs in the Workers runtime: see test/worker.test.ts. This covers the adapter and
// the migration on the same SQLite engine through a wrapper shaped like D1's API.
const read = (name: string) => readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8');

function d1(db: DatabaseSync): D1DatabaseLike {
  return {
    prepare: (query) => ({
      bind: (...values) => ({
        run: async () => db.prepare(query).run(...(values as (string | number | null)[])),
        all: async <T,>() => ({ results: db.prepare(query).all(...(values as (string | number | null)[])).map((row) => ({ ...row })) as T[] }),
      }),
    }),
  };
}

const record = (overrides: Partial<SubjectRequestRecord> = {}): SubjectRequestRecord => ({
  id: '0123456789abcdef0123456789abcdef',
  type: 'access',
  email: 'ada@example.org',
  emailHash: 'e'.repeat(64),
  subjectHash: 'f'.repeat(64),
  details: 'Account "ada".',
  locale: 'en',
  policyHash: 'a'.repeat(64),
  receivedAt: '2026-01-31T10:00:00.000Z',
  dueAt: '2026-02-28T10:00:00.000Z',
  extendedDueAt: null,
  extensionReason: null,
  status: 'received',
  confirmedAt: null,
  closedAt: null,
  outcome: null,
  notifiedAt: null,
  confirmationSentAt: null,
  ...overrides,
});

let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(read('0001_consent_receipts.sql'));
  db.exec(read('0002_subject_requests.sql'));
});

describe('the migration', () => {
  it('creates a STRICT table with the documented columns and no column for addresses, agents or headers', () => {
    const columns = db.prepare(`SELECT name, type, "notnull" FROM pragma_table_info('${SUBJECT_REQUESTS_TABLE}') ORDER BY cid`).all();
    expect(columns.map((column) => `${column.name} ${column.type}${column.notnull ? ' NOT NULL' : ''}`)).toEqual([
      'id TEXT NOT NULL',
      'type TEXT NOT NULL',
      'email TEXT NOT NULL',
      'email_hash TEXT NOT NULL',
      'subject_hash TEXT',
      'details TEXT',
      'locale TEXT NOT NULL',
      'policy_hash TEXT NOT NULL',
      'received_at TEXT NOT NULL',
      'due_at TEXT NOT NULL',
      'extended_due_at TEXT',
      'extension_reason TEXT',
      'status TEXT NOT NULL',
      'confirmed_at TEXT',
      'closed_at TEXT',
      'outcome TEXT',
      'notified_at TEXT',
      'confirmation_sent_at TEXT',
    ]);
    const slots = db.prepare(`SELECT name, type, "notnull" FROM pragma_table_info('subject_request_confirmation_slots') ORDER BY cid`).all();
    expect(slots.map((column) => `${column.name} ${column.type}${column.notnull ? ' NOT NULL' : ''}`)).toEqual(['rate_key TEXT NOT NULL', 'window_start TEXT NOT NULL', 'count INTEGER NOT NULL']);
    expect(db.prepare(`SELECT strict FROM pragma_table_list WHERE name = '${SUBJECT_REQUESTS_TABLE}'`).get()).toEqual({ strict: 1 });
  });

  it.each([
    ['id', 'short'],
    ['type', 'rectification'],
    ['email', 'no-at-sign'],
    ['email_hash', 'x'],
    ['subject_hash', 'F'.repeat(64)],
    ['details', 'x'.repeat(2001)],
    ['policy_hash', 'a'.repeat(63)],
    ['status', 'open'],
  ])('refuses a row whose %s is %j', async (column, value) => {
    const store = createD1SubjectRequestStore(d1(db));
    const row = record();
    const key = column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()) as keyof SubjectRequestRecord;
    await expect(store.create({ ...row, [key]: value } as SubjectRequestRecord)).rejects.toThrow(/CHECK constraint/);
  });

  it('refuses a closed row without an outcome, and an extension without a reason', async () => {
    const store = createD1SubjectRequestStore(d1(db));
    await expect(store.create(record({ status: 'closed', closedAt: '2026-02-01T00:00:00.000Z' }))).rejects.toThrow(/CHECK constraint/);
    await expect(store.create(record({ extendedDueAt: '2026-04-28T10:00:00.000Z' }))).rejects.toThrow(/CHECK constraint/);
  });

  it.each([
    ['type', "'erasure'"],
    ['email', "'mallory@example.org'"],
    ['email_hash', `'${'0'.repeat(64)}'`],
    ['subject_hash', 'NULL'],
    ['details', "'changed'"],
    ['locale', "'de'"],
    ['policy_hash', `'${'b'.repeat(64)}'`],
    ['received_at', "'2026-01-01T00:00:00.000Z'"],
    ['due_at', "'2027-01-01T00:00:00.000Z'"],
  ])('refuses to change %s of a stored request, in SQLite itself', async (column, value) => {
    await createD1SubjectRequestStore(d1(db)).create(record());
    expect(() => db.prepare(`UPDATE ${SUBJECT_REQUESTS_TABLE} SET ${column} = ${value}`).run()).toThrow(/content of a request cannot be changed/);
  });

  it('refuses any change to a closed request, and a second confirmation time', async () => {
    const store = createD1SubjectRequestStore(d1(db));
    await store.create(record());
    await store.confirm(record().id, '2026-02-01T00:00:00.000Z');
    expect(() => db.prepare(`UPDATE ${SUBJECT_REQUESTS_TABLE} SET confirmed_at = '2026-02-02T00:00:00.000Z'`).run()).toThrow(/confirmation cannot be changed/);
    await store.close(record().id, { outcome: 'data sent', at: '2026-02-10T00:00:00.000Z' });
    expect(() => db.prepare(`UPDATE ${SUBJECT_REQUESTS_TABLE} SET outcome = 'nothing'`).run()).toThrow(/closed request cannot be changed/);
    expect(() => db.prepare(`UPDATE ${SUBJECT_REQUESTS_TABLE} SET status = 'received', closed_at = NULL`).run()).toThrow(/closed request cannot be changed/);
  });
});

/** The same behaviour from both stores. */
describe.each([
  ['D1', () => createD1SubjectRequestStore(d1(db))],
  ['memory', () => createMemorySubjectRequestStore()],
] as [string, () => SubjectRequestStore][])('the %s store', (_, make) => {
  it('stores and reads back a request exactly', async () => {
    const store = make();
    await store.create(record());
    expect(await store.getById(record().id)).toEqual(record());
    expect(await store.getById('f'.repeat(32))).toBeNull();
  });

  it('refuses a second request with the same id', async () => {
    const store = make();
    await store.create(record());
    await expect(store.create(record())).rejects.toThrow();
  });

  it('confirms only a received request', async () => {
    const store = make();
    await store.create(record());
    expect(await store.confirm(record().id, '2026-02-01T00:00:00.000Z')).toBe(true);
    expect(await store.confirm(record().id, '2026-02-02T00:00:00.000Z')).toBe(false);
    expect(await store.getById(record().id)).toMatchObject({ status: 'confirmed', confirmedAt: '2026-02-01T00:00:00.000Z' });
    expect(await store.confirm('f'.repeat(32), '2026-02-02T00:00:00.000Z')).toBe(false);
  });

  it('records the notification, the confirmation email, an extension and the closing; then nothing more', async () => {
    const store = make();
    const { id } = record();
    await store.create(record());
    expect(await store.markNotified(id, '2026-01-31T10:00:01.000Z')).toBe(true);
    expect(await store.markConfirmationSent(id, '2026-01-31T10:00:02.000Z')).toBe(true);
    expect(await store.extend(id, { dueAt: '2026-04-28T10:00:00.000Z', reason: 'Many systems to search.' })).toBe(true);
    expect(await store.close(id, { outcome: 'data sent', at: '2026-03-01T00:00:00.000Z' })).toBe(true);
    expect(await store.getById(id)).toMatchObject({
      notifiedAt: '2026-01-31T10:00:01.000Z',
      confirmationSentAt: '2026-01-31T10:00:02.000Z',
      extendedDueAt: '2026-04-28T10:00:00.000Z',
      extensionReason: 'Many systems to search.',
      status: 'closed',
      closedAt: '2026-03-01T00:00:00.000Z',
      outcome: 'data sent',
    });
    expect(await store.close(id, { outcome: 'again', at: '2026-03-02T00:00:00.000Z' })).toBe(false);
    expect(await store.extend(id, { dueAt: '2026-05-28T10:00:00.000Z', reason: 'x' })).toBe(false);
    expect(await store.markNotified(id, '2026-03-02T00:00:00.000Z')).toBe(false);
  });

  it('reserves a confirmation slot per key once per window, and up to a cap', async () => {
    const store = make();
    const at = (time: string, windowStart: string, cap = 1) => ({ at: time, windowStart, cap });
    const key = 'e'.repeat(64);
    expect(await store.reserveConfirmationSlot(key, at('2026-01-01T10:00:00.000Z', '2026-01-01T09:00:00.000Z'))).toBe(true);
    expect(await store.reserveConfirmationSlot(key, at('2026-01-01T10:30:00.000Z', '2026-01-01T09:30:00.000Z'))).toBe(false);
    expect(await store.reserveConfirmationSlot('d'.repeat(64), at('2026-01-01T10:30:00.000Z', '2026-01-01T09:30:00.000Z'))).toBe(true);
    expect(await store.reserveConfirmationSlot(key, at('2026-01-01T11:00:01.000Z', '2026-01-01T10:00:01.000Z'))).toBe(true);
    const all = '*';
    const capped = await Promise.all([1, 2, 3, 4].map(() => store.reserveConfirmationSlot(all, at('2026-01-01T10:00:00.000Z', '2026-01-01T09:00:00.000Z', 3))));
    expect(capped.filter(Boolean)).toHaveLength(3);
    expect(await store.reserveConfirmationSlot(all, at('2026-01-01T11:00:01.000Z', '2026-01-01T10:00:01.000Z', 3))).toBe(true);
  });

  it('releases a reservation, so the key can reserve again at once', async () => {
    const store = make();
    const slot = { at: '2026-01-01T10:00:00.000Z', windowStart: '2026-01-01T09:00:00.000Z', cap: 1 };
    expect(await store.reserveConfirmationSlot('e'.repeat(64), slot)).toBe(true);
    await store.releaseConfirmationSlot('e'.repeat(64), slot.at);
    expect(await store.reserveConfirmationSlot('e'.repeat(64), { ...slot, at: '2026-01-01T10:01:00.000Z' })).toBe(true);
    // Releasing someone else's later window does nothing.
    await store.releaseConfirmationSlot('e'.repeat(64), slot.at);
    expect(await store.reserveConfirmationSlot('e'.repeat(64), { ...slot, at: '2026-01-01T10:02:00.000Z' })).toBe(false);
  });

  it('forgets expired per-address windows, on the next reservation and on request, but keeps the global row', async () => {
    const store = make();
    const slot = (at: string, windowStart: string) => ({ at, windowStart, cap: 5 });
    await store.reserveConfirmationSlot('e'.repeat(64), slot('2026-01-01T10:00:00.000Z', '2026-01-01T09:00:00.000Z'));
    await store.reserveConfirmationSlot('*', slot('2026-01-01T10:00:00.000Z', '2026-01-01T09:00:00.000Z'));
    expect(await store.deleteExpiredConfirmationSlots('2026-01-01T09:59:00.000Z')).toBe(0);
    expect(await store.deleteExpiredConfirmationSlots('2026-01-01T10:00:00.000Z')).toBe(1);
    await store.reserveConfirmationSlot('d'.repeat(64), slot('2026-01-01T10:00:00.000Z', '2026-01-01T09:00:00.000Z'));
    await store.reserveConfirmationSlot('c'.repeat(64), slot('2026-01-01T12:00:00.000Z', '2026-01-01T11:00:00.000Z'));
    expect(await store.deleteExpiredConfirmationSlots('2026-01-01T11:59:00.000Z')).toBe(0);
  });

  it('lists open requests, and those due by a time by their extended deadline if any', async () => {
    const store = make();
    await store.create(record({ id: 'a'.repeat(32), receivedAt: '2026-01-01T00:00:00.000Z', dueAt: '2026-02-01T00:00:00.000Z' }));
    await store.create(record({ id: 'b'.repeat(32), receivedAt: '2026-01-02T00:00:00.000Z', dueAt: '2026-02-02T00:00:00.000Z', extendedDueAt: '2026-04-02T00:00:00.000Z', extensionReason: 'Complex.' }));
    await store.create(record({ id: 'c'.repeat(32), receivedAt: '2026-01-03T00:00:00.000Z', dueAt: '2026-02-03T00:00:00.000Z' }));
    await store.close('c'.repeat(32), { outcome: 'erased', at: '2026-01-20T00:00:00.000Z' });
    expect((await store.listOpen()).map((request) => request.id[0])).toEqual(['a', 'b']);
    expect((await store.listDueBefore('2026-03-01T00:00:00.000Z')).map((request) => request.id[0])).toEqual(['a']);
    expect((await store.listDueBefore('2026-04-02T00:00:00.000Z')).map((request) => request.id[0])).toEqual(['a', 'b']);
  });

  it('deletes only closed requests closed before the cutoff', async () => {
    const store = make();
    await store.create(record({ id: 'a'.repeat(32) }));
    await store.create(record({ id: 'b'.repeat(32) }));
    await store.create(record({ id: 'c'.repeat(32) }));
    await store.close('a'.repeat(32), { outcome: 'data sent', at: '2023-01-01T00:00:00.000Z' });
    await store.close('b'.repeat(32), { outcome: 'data sent', at: '2026-01-01T00:00:00.000Z' });
    expect(await store.deleteClosedBefore('2024-01-01T00:00:00.000Z')).toBe(1);
    expect((await Promise.all(['a', 'b', 'c'].map((letter) => store.getById(letter.repeat(32))))).map((request) => request?.status ?? null)).toEqual([null, 'closed', 'received']);
  });
});

describe('the D1 confirmation slots', () => {
  it('keep no address: the rate key is a keyed hash, and expired rows are deleted', async () => {
    const store = createD1SubjectRequestStore(d1(db));
    await store.reserveConfirmationSlot('e'.repeat(64), { at: '2026-01-01T10:00:00.000Z', windowStart: '2026-01-01T09:00:00.000Z', cap: 1 });
    await store.reserveConfirmationSlot('*', { at: '2026-01-01T10:00:00.000Z', windowStart: '2026-01-01T09:00:00.000Z', cap: 9 });
    await store.reserveConfirmationSlot('d'.repeat(64), { at: '2026-01-01T12:00:00.000Z', windowStart: '2026-01-01T11:00:00.000Z', cap: 1 });
    const keys = db.prepare('SELECT rate_key FROM subject_request_confirmation_slots ORDER BY rate_key').all().map((row) => row.rate_key);
    expect(keys).toEqual(['*', 'd'.repeat(64)]);
    expect(() => db.prepare("INSERT INTO subject_request_confirmation_slots VALUES ('ada@example.org', 'x', 1)").run()).toThrow(/CHECK constraint/);
  });
});

describe('the D1 receipt store, by subject', () => {
  it('lists and deletes the receipts of one subject hash, and no others', async () => {
    const store = createD1ReceiptStore(d1(db));
    const receipt = (subjectHash: string, event: 'first' | 'change') => ({
      subjectHash,
      event,
      accepted: [{ purpose: 'analytics', version: 2 }],
      rejected: [],
      policyHash: 'a'.repeat(64),
      revision: 2,
      clientTimestamp: '2026-11-28T09:59:58.123Z',
      receivedAt: '2026-11-28T10:00:00.000Z',
    });
    await store.append(receipt('f'.repeat(64), 'first'));
    await store.append(receipt('e'.repeat(64), 'first'));
    await store.append(receipt('f'.repeat(64), 'change'));
    expect(await store.listBySubject('f'.repeat(64))).toEqual([receipt('f'.repeat(64), 'first'), receipt('f'.repeat(64), 'change')]);
    expect(await store.deleteBySubject('f'.repeat(64))).toBe(2);
    expect(await store.listBySubject('f'.repeat(64))).toEqual([]);
    expect(await store.listBySubject('e'.repeat(64))).toHaveLength(1);
  });
});
