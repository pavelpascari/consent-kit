import type { ReceiptStore, StoredReceipt } from './store.ts';

/**
 * The part of Cloudflare's `D1Database` this adapter uses. Declared structurally so that
 * nothing here imports Cloudflare's types; a real `env.DB` binding satisfies it.
 */
export interface D1DatabaseLike {
  prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown> } };
}

/** The table `migrations/0001_consent_receipts.sql` creates. */
export const RECEIPTS_TABLE = 'consent_receipts';

const INSERT = `INSERT INTO ${RECEIPTS_TABLE} (subject_hash, event, accepted, rejected, policy_hash, revision, client_timestamp, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * A `ReceiptStore` over a D1 database (Cloudflare's SQLite) migrated with
 * `migrations/0001_consent_receipts.sql`. One INSERT per receipt, nothing else: it never
 * updates or deletes. `accepted` and `rejected` are stored as JSON arrays.
 */
export function createD1ReceiptStore(db: D1DatabaseLike): ReceiptStore {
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
  };
}
