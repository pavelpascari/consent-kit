import type { ReceiptPurpose } from './receipt.ts';

/**
 * One stored receipt: the proof of one decision. It holds no personal data beyond
 * `subjectHash`; the `consentId`, IP address, user agent, headers, URL and raw body are
 * never part of it.
 */
export interface StoredReceipt {
  /** HMAC-SHA-256(key, consentId), lowercase hex. */
  subjectHash: string;
  event: 'first' | 'change';
  /** Sorted by purpose. */
  accepted: readonly ReceiptPurpose[];
  /** Sorted by purpose. */
  rejected: readonly ReceiptPurpose[];
  policyHash: string;
  revision: number;
  /** The browser's claim, ISO 8601 UTC. */
  clientTimestamp: string;
  /** The server's clock, ISO 8601 UTC: the time of record. */
  receivedAt: string;
}

/**
 * Where receipts go. Append-only by design: there is no method that changes a receipt.
 * Rejecting the promise makes the handler answer 503 and store nothing.
 */
export interface ReceiptStore {
  append(receipt: StoredReceipt): Promise<void>;
}

/**
 * A receipt store that can also be read and erased by subject, for answering data subject
 * requests (`findReceipts`, `eraseReceipts`). The receipt handler never reads or deletes; the
 * subject request handler only counts, for the notification.
 */
export interface SubjectReceiptStore extends ReceiptStore {
  /** Every receipt of one subject hash, in the order received. */
  listBySubject(subjectHash: string): Promise<StoredReceipt[]>;
  /** Deletes every receipt of one subject hash; resolves to how many. */
  deleteBySubject(subjectHash: string): Promise<number>;
}

/** A store that keeps receipts in an array, for tests and local development. */
export function createMemoryReceiptStore(): SubjectReceiptStore & { readonly receipts: readonly StoredReceipt[] } {
  const receipts: StoredReceipt[] = [];
  return {
    receipts,
    async append(receipt) {
      receipts.push(structuredClone(receipt));
    },
    async listBySubject(subjectHash) {
      return receipts.filter((receipt) => receipt.subjectHash === subjectHash).map((receipt) => structuredClone(receipt));
    },
    async deleteBySubject(subjectHash) {
      let deleted = 0;
      for (let index = receipts.length - 1; index >= 0; index -= 1) {
        if (receipts[index]?.subjectHash !== subjectHash) continue;
        receipts.splice(index, 1);
        deleted += 1;
      }
      return deleted;
    },
  };
}
