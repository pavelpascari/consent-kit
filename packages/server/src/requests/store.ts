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
  /** When the last confirmation email to the requester went out. Rate-limits them per address. */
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
  /** The latest `confirmationSentAt` of any request of this email hash, or `null`. */
  lastConfirmationSentAt(emailHash: string): Promise<string | null>;
  extend(id: string, extension: { dueAt: string; reason: string }): Promise<boolean>;
  close(id: string, closing: { outcome: string; at: string }): Promise<boolean>;
  /** Every request that is not closed, oldest first. */
  listOpen(): Promise<SubjectRequestRecord[]>;
  /** Open requests whose deadline (the extended one, if any) is at or before `at`, oldest first. */
  listDueBefore(at: string): Promise<SubjectRequestRecord[]>;
  /** Deletes closed requests closed before `at`; resolves to how many. For retention only. */
  deleteClosedBefore(at: string): Promise<number>;
}

/** The deadline that applies: the extended one, if any. */
export function effectiveDueAt(record: Pick<SubjectRequestRecord, 'dueAt' | 'extendedDueAt'>): string {
  return record.extendedDueAt ?? record.dueAt;
}

/** A store that keeps requests in memory, for tests and local development. */
export function createMemorySubjectRequestStore(): SubjectRequestStore & { readonly requests: readonly SubjectRequestRecord[] } {
  const requests: SubjectRequestRecord[] = [];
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
    async lastConfirmationSentAt(emailHash) {
      const times = requests.filter((request) => request.emailHash === emailHash && request.confirmationSentAt !== null).map((request) => request.confirmationSentAt as string);
      return times.length === 0 ? null : times.sort().at(-1) ?? null;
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
