import type { ReceiptPurpose } from './receipt.ts';
import type { SubjectReceiptStore, StoredReceipt } from './store.ts';

/**
 * The part of Cloudflare's `D1Database` these adapters use. Declared structurally so that
 * nothing here imports Cloudflare's types; a real `env.DB` binding satisfies it.
 */
export interface D1DatabaseLike {
  prepare(query: string): {
    bind(...values: unknown[]): {
      /** D1 resolves to `{ meta: { changes } }` among others. */
      run(): Promise<unknown>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    };
  };
}

/** The table `migrations/0001_consent_receipts.sql` creates. */
export const RECEIPTS_TABLE = 'consent_receipts';

const INSERT = `INSERT INTO ${RECEIPTS_TABLE} (subject_hash, event, accepted, rejected, policy_hash, revision, client_timestamp, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
const SELECT_BY_SUBJECT = `SELECT subject_hash, event, accepted, rejected, policy_hash, revision, client_timestamp, received_at FROM ${RECEIPTS_TABLE} WHERE subject_hash = ? ORDER BY id`;
const DELETE_BY_SUBJECT = `DELETE FROM ${RECEIPTS_TABLE} WHERE subject_hash = ?`;

interface ReceiptRow {
  subject_hash: string;
  event: 'first' | 'change';
  accepted: string;
  rejected: string;
  policy_hash: string;
  revision: number;
  client_timestamp: string;
  received_at: string;
}

/** `meta.changes` of a D1 (or node:sqlite) run result: the rows a statement changed. */
export function changesOf(result: unknown): number {
  if (typeof result !== 'object' || result === null) return 0;
  const meta = (result as { meta?: { changes?: unknown }; changes?: unknown }).meta;
  const changes = meta?.changes ?? (result as { changes?: unknown }).changes;
  return typeof changes === 'number' ? changes : typeof changes === 'bigint' ? Number(changes) : 0;
}

/**
 * A receipt store over a D1 database (Cloudflare's SQLite) migrated with
 * `migrations/0001_consent_receipts.sql`. The handler only ever INSERTs, one row per receipt;
 * `accepted` and `rejected` are stored as JSON arrays. `listBySubject` and `deleteBySubject`
 * serve the person who answers a subject request (`findReceipts`, `eraseReceipts`); nothing
 * calls them on its own.
 */
export function createD1ReceiptStore(db: D1DatabaseLike): SubjectReceiptStore {
  return {
    async append(receipt: StoredReceipt) {
      await db
        .prepare(INSERT)
        .bind(
          receipt.subjectHash,
          receipt.event,
          JSON.stringify(receipt.accepted.map(({ purpose, version }) => ({ purpose, version }))),
          JSON.stringify(receipt.rejected.map(({ purpose, version }) => ({ purpose, version }))),
          receipt.policyHash,
          receipt.revision,
          receipt.clientTimestamp,
          receipt.receivedAt,
        )
        .run();
    },
    async listBySubject(subjectHash) {
      const { results } = await db.prepare(SELECT_BY_SUBJECT).bind(subjectHash).all<ReceiptRow>();
      return results.map((row) => ({
        subjectHash: row.subject_hash,
        event: row.event,
        accepted: JSON.parse(row.accepted) as ReceiptPurpose[],
        rejected: JSON.parse(row.rejected) as ReceiptPurpose[],
        policyHash: row.policy_hash,
        revision: row.revision,
        clientTimestamp: row.client_timestamp,
        receivedAt: row.received_at,
      }));
    },
    async deleteBySubject(subjectHash) {
      return changesOf(await db.prepare(DELETE_BY_SUBJECT).bind(subjectHash).run());
    },
  };
}
