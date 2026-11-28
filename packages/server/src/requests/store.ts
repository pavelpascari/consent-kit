import type { SubjectRequestType } from './manifest.ts';

export type SubjectRequestStatus = 'received' | 'confirmed' | 'closed';

/**
 * One data subject request, as stored. Its content (who asked for what, when, under which
 * policy) is fixed once created; only its progress changes: confirmation, the notification
 * having gone out, an extension of the deadline, and closing with an outcome. No IP address,
 * user agent or request header is part of it.
 */
export interface SubjectRequestRecord {
  /** 128 random bits, 32 lowercase hex digits. */
  id: string;
  type: SubjectRequestType;
  /** As given, trimmed: needed to answer. */
  email: string;
  /** HMAC-SHA-256(key, lowercased email), lowercase hex: finds the requests of one address. */
  emailHash: string;
  /** HMAC-SHA-256(key, consentId) of the browser's consent cookie, the same hash consent receipts carry; `null` without the cookie. */
  subjectHash: string | null;
  details: string | null;
  /** The locale of the form the request came from. */
  locale: string;
  /** The policy of the build that received it. */
  policyHash: string;
  /** ISO 8601 UTC, the server's clock. */
  receivedAt: string;
  /** One calendar month after `receivedAt` (Art. 12(3) GDPR). */
  dueAt: string;
  /** A deadline extended by up to two further months, with the reason given to the requester. */
  extendedDueAt: string | null;
  extensionReason: string | null;
  status: SubjectRequestStatus;
  confirmedAt: string | null;
  closedAt: string | null;
  /** What was done, in a few words: "data sent", "erased", "refused: identity not shown". */
  outcome: string | null;
  /** When the email to `notify` went out; `null` while it has not (the reminder lists such requests). */
  notifiedAt: string | null;
  /** When the confirmation email of this request went out, if it did. */
  confirmationSentAt: string | null;
}

/**
 * Where requests are kept. `create` is the one write the handler waits for before answering:
 * when it rejects, the visitor is told that the request was not received.
 *
 * The update methods only ever touch the progress columns, and never a closed request (the D1
 * migration enforces the same with triggers). Methods that update by id resolve to whether a
 * request was changed.
 */
export interface SubjectRequestStore {
  create(record: SubjectRequestRecord): Promise<void>;
  getById(id: string): Promise<SubjectRequestRecord | null>;
  /** `received` → `confirmed`. False when the request is unknown, already confirmed or closed. */
  confirm(id: string, at: string): Promise<boolean>;
  markNotified(id: string, at: string): Promise<boolean>;
  markConfirmationSent(id: string, at: string): Promise<boolean>;
  /**
   * Reserves one confirmation email under the rate key `key`, atomically: allowed when the key
   * has no window starting after `slot.windowStart` (a new window then starts at `slot.at`), or
   * its current window has sent fewer than `slot.cap`. Of several concurrent calls, only as many
   * as the cap allows resolve `true`; the caller sends only then.
   */
  reserveConfirmationSlot(key: string, slot: ConfirmationSlot): Promise<boolean>;
  /**
   * Undoes a reservation of `key` made at `at` that sent nothing (the global cap refused), so
   * the address is not locked out for an hour. Does nothing if the window is not that one.
   */
  releaseConfirmationSlot(key: string, at: string): Promise<void>;
  /**
   * Deletes the per-address windows that started at or before `windowStart` (they have ended),
   * never the global "*" row; resolves to how many. Called by every reservation and by
   * `sweepClosedRequests`, so no rate-limit row outlives its window for long.
   */
  deleteExpiredConfirmationSlots(windowStart: string): Promise<number>;
  extend(id: string, extension: { dueAt: string; reason: string }): Promise<boolean>;
  close(id: string, closing: { outcome: string; at: string }): Promise<boolean>;
  /** Every request that is not closed, oldest first. */
  listOpen(): Promise<SubjectRequestRecord[]>;
  /** Open requests whose deadline (the extended one, if any) is at or before `at`, oldest first. */
  listDueBefore(at: string): Promise<SubjectRequestRecord[]>;
  /** Deletes closed requests closed before `at`; resolves to how many. For retention only. */
  deleteClosedBefore(at: string): Promise<number>;
}

export interface ConfirmationSlot {
  /** Now, ISO 8601 UTC. */
  at: string;
  /** A window that started at or before this has ended: `at` less the window length. */
  windowStart: string;
  /** Sends allowed per window. */
  cap: number;
}

/** The deadline that applies: the extended one, if any. */
export function effectiveDueAt(record: Pick<SubjectRequestRecord, 'dueAt' | 'extendedDueAt'>): string {
  return record.extendedDueAt ?? record.dueAt;
}

/** A store that keeps requests in memory, for tests and local development. */
export function createMemorySubjectRequestStore(): SubjectRequestStore & { readonly requests: readonly SubjectRequestRecord[] } {
  const requests: SubjectRequestRecord[] = [];
  const slots = new Map<string, { windowStart: string; count: number }>();
  const expire = (windowStart: string) => {
    let deleted = 0;
    for (const [key, slot] of slots) {
      if (key === '*' || slot.windowStart > windowStart) continue;
      slots.delete(key);
      deleted += 1;
    }
    return deleted;
  };
  const open = (id: string) => requests.find((request) => request.id === id && request.status !== 'closed');
  const update = (id: string, change: (request: SubjectRequestRecord) => boolean): Promise<boolean> => {
    const request = open(id);
    return Promise.resolve(request === undefined ? false : change(request));
  };
  const byReceived = (a: SubjectRequestRecord, b: SubjectRequestRecord) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0);
  return {
    requests,
    async create(record) {
      if (requests.some((request) => request.id === record.id)) throw new Error(`consent-kit: request ${record.id} exists already`);
      requests.push(structuredClone(record));
    },
    async getById(id) {
      const request = requests.find((candidate) => candidate.id === id);
      return request === undefined ? null : structuredClone(request);
    },
    confirm: (id, at) =>
      update(id, (request) => {
        if (request.status !== 'received') return false;
        request.status = 'confirmed';
        request.confirmedAt = at;
        return true;
      }),
    markNotified: (id, at) => update(id, (request) => ((request.notifiedAt = at), true)),
    markConfirmationSent: (id, at) => update(id, (request) => ((request.confirmationSentAt = at), true)),
    // No await between the check and the write: atomic within the one JavaScript thread.
    async reserveConfirmationSlot(key, slot) {
      expire(slot.windowStart);
      const current = slots.get(key);
      if (current === undefined || current.windowStart <= slot.windowStart) {
        slots.set(key, { windowStart: slot.at, count: 1 });
        return true;
      }
      if (current.count >= slot.cap) return false;
      current.count += 1;
      return true;
    },
    async releaseConfirmationSlot(key, at) {
      const current = slots.get(key);
      if (current !== undefined && current.windowStart === at && current.count === 1) slots.delete(key);
    },
    async deleteExpiredConfirmationSlots(windowStart) {
      return expire(windowStart);
    },
    extend: (id, extension) =>
      update(id, (request) => {
        request.extendedDueAt = extension.dueAt;
        request.extensionReason = extension.reason;
        return true;
      }),
    close: (id, closing) =>
      update(id, (request) => {
        request.status = 'closed';
        request.closedAt = closing.at;
        request.outcome = closing.outcome;
        return true;
      }),
    async listOpen() {
      return requests.filter((request) => request.status !== 'closed').sort(byReceived).map((request) => structuredClone(request));
    },
    async listDueBefore(at) {
      return requests.filter((request) => request.status !== 'closed' && effectiveDueAt(request) <= at).sort(byReceived).map((request) => structuredClone(request));
    },
    async deleteClosedBefore(at) {
      let deleted = 0;
      for (let index = requests.length - 1; index >= 0; index -= 1) {
        const request = requests[index] as SubjectRequestRecord;
        if (request.status === 'closed' && request.closedAt !== null && request.closedAt < at) {
          requests.splice(index, 1);
          deleted += 1;
        }
      }
      return deleted;
    },
  };
}
