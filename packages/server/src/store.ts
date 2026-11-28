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
 * Where receipts go. Append-only by design: there is no method that changes or removes a
 * receipt. Rejecting the promise makes the handler answer 503 and store nothing.
 */
export interface ReceiptStore {
  append(receipt: StoredReceipt): Promise<void>;
}

/** A store that keeps receipts in an array, for tests and local development. */
export function createMemoryReceiptStore(): ReceiptStore & { readonly receipts: readonly StoredReceipt[] } {
  const receipts: StoredReceipt[] = [];
  return {
    receipts,
    async append(receipt) {
      receipts.push(structuredClone(receipt));
    },
  };
}
