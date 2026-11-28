import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1ReceiptStore, RECEIPTS_TABLE, type D1DatabaseLike, type StoredReceipt } from './index.ts';

// The real D1 runs in the Workers runtime: see test/worker.test.ts. This covers the adapter
// and the migration on the same SQLite engine through a wrapper shaped like D1's API.
const MIGRATION = readFileSync(new URL('../migrations/0001_consent_receipts.sql', import.meta.url), 'utf8');

function d1(db: DatabaseSync): D1DatabaseLike {
  return {
    prepare: (query) => ({
      bind: (...values) => ({
        run: async () => db.prepare(query).run(...(values as (string | number)[])),
        all: async <T,>() => ({ results: db.prepare(query).all(...(values as (string | number)[])) as T[] }),
      }),
    }),
  };
}

const RECEIPT: StoredReceipt = {
  subjectHash: 'f'.repeat(64),
  event: 'change',
  accepted: [],
  rejected: [
    { purpose: 'analytics', version: 2 },
    { purpose: 'media', version: 1 },
  ],
  policyHash: 'a'.repeat(64),
  revision: 2,
  clientTimestamp: '2026-11-28T09:59:58.123Z',
  receivedAt: '2026-11-28T10:00:00.000Z',
};

let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(MIGRATION);
});

describe('the migration', () => {
  it('creates the append-only table with an index on the subject hash and one on the time received', () => {
    const columns = db.prepare(`SELECT name, type, "notnull" FROM pragma_table_info('${RECEIPTS_TABLE}') ORDER BY cid`).all();
    expect(columns.map((column) => `${column.name} ${column.type}${column.notnull ? ' NOT NULL' : ''}`)).toEqual([
      'id INTEGER',
      'subject_hash TEXT NOT NULL',
      'event TEXT NOT NULL',
      'accepted TEXT NOT NULL',
      'rejected TEXT NOT NULL',
      'policy_hash TEXT NOT NULL',
      'revision INTEGER NOT NULL',
      'client_timestamp TEXT NOT NULL',
      'received_at TEXT NOT NULL',
    ]);
    const indexes = db.prepare(`SELECT name FROM pragma_index_list('${RECEIPTS_TABLE}') ORDER BY name`).all();
    expect(indexes.map((index) => index.name)).toEqual(['consent_receipts_received_at', 'consent_receipts_subject_hash']);
    const indexed = (name: string) => db.prepare(`SELECT name FROM pragma_index_info('${name}')`).all().map((column) => column.name);
    expect(indexed('consent_receipts_subject_hash')).toEqual(['subject_hash']);
    expect(indexed('consent_receipts_received_at')).toEqual(['received_at']);
  });

  it('has no column for an IP address, user agent, URL, header, raw body or consent id', () => {
    const names = db.prepare(`SELECT name FROM pragma_table_info('${RECEIPTS_TABLE}')`).all().map((column) => String(column.name));
    for (const name of names) expect(name).not.toMatch(/ip|agent|url|header|body|consent_id/i);
  });
});

describe('createD1ReceiptStore', () => {
  it('inserts one row per receipt, with the purposes as JSON', async () => {
    const store = createD1ReceiptStore(d1(db));
    await store.append(RECEIPT);
    await store.append({ ...RECEIPT, event: 'first' });
    expect(db.prepare(`SELECT * FROM ${RECEIPTS_TABLE} ORDER BY id`).all()).toEqual([
      {
        id: 1,
        subject_hash: RECEIPT.subjectHash,
        event: 'change',
        accepted: '[]',
        rejected: '[{"purpose":"analytics","version":2},{"purpose":"media","version":1}]',
        policy_hash: RECEIPT.policyHash,
        revision: 2,
        client_timestamp: RECEIPT.clientTimestamp,
        received_at: RECEIPT.receivedAt,
      },
      expect.objectContaining({ id: 2, event: 'first' }),
    ]);
  });

  it('lets the database refuse what the handler would never write', async () => {
    const store = createD1ReceiptStore(d1(db));
    await expect(store.append({ ...RECEIPT, subjectHash: 'not-a-hash' })).rejects.toThrow(/CHECK constraint/);
    await expect(store.append({ ...RECEIPT, event: 'other' as 'first' })).rejects.toThrow(/CHECK constraint/);
    await expect(store.append({ ...RECEIPT, policyHash: 'A'.repeat(64) })).rejects.toThrow(/CHECK constraint/);
    expect(db.prepare(`SELECT count(*) AS n FROM ${RECEIPTS_TABLE}`).get()).toEqual({ n: 0 });
  });

  it('cannot change a stored receipt', async () => {
    await createD1ReceiptStore(d1(db)).append(RECEIPT);
    expect(() => db.exec(`UPDATE ${RECEIPTS_TABLE} SET event = 'first'`)).toThrow(/append-only/);
    expect(db.prepare(`SELECT event FROM ${RECEIPTS_TABLE}`).get()).toEqual({ event: 'change' });
  });

  it('keeps the purposes queryable with SQLite’s JSON functions', async () => {
    const store = createD1ReceiptStore(d1(db));
    await store.append(RECEIPT);
    await store.append({ ...RECEIPT, accepted: [{ purpose: 'analytics', version: 2 }], rejected: [{ purpose: 'media', version: 1 }] });
    const rows = db
      .prepare(`SELECT r.id FROM ${RECEIPTS_TABLE} r, json_each(r.accepted) p WHERE json_extract(p.value, '$.purpose') = 'analytics'`)
      .all();
    expect(rows).toEqual([{ id: 2 }]);
  });
});
