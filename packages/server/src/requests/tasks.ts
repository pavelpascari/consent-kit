import type { EmailSender } from '../email.ts';
import type { SubjectReceiptStore, StoredReceipt } from '../store.ts';
import { subjectHasher } from '../subject.ts';
import { retentionCutoff } from './dates.ts';
import { CONFIRMATION_RATE_LIMIT_MS } from './handler.ts';
import { reminderEmail } from './emails.ts';
import { parseSubjectRequestManifest } from './manifest.ts';
import { effectiveDueAt, type SubjectRequestRecord, type SubjectRequestStore } from './store.ts';

export interface RemindOptions {
  store: SubjectRequestStore;
  sender: EmailSender;
  /** The `subject-requests.manifest.gen.json`: the texts of the reminder, and `notify`. */
  manifest: unknown;
  /** The From address. */
  from: string;
  /** Where the reminder goes. Default: the manifest's `notify`. */
  notify?: string;
  now?: Date;
  /** Requests due within this many days are listed, with the overdue ones. Default 7. */
  withinDays?: number;
}

export interface RemindResult {
  /** The requests the reminder listed; empty when none was sent. */
  listed: SubjectRequestRecord[];
  sent: boolean;
}

/**
 * For a Cron Trigger: one email to the controller's mailbox listing every open request that is
 * overdue or due within `withinDays`, and every open request whose notification never went
 * out (so a failed notification is not lost). Nothing is sent when there is none. A failure of
 * the store or the sender rejects, so the scheduled run is reported as failed.
 */
export async function remindDueRequests(options: RemindOptions): Promise<RemindResult> {
  const manifest = parseSubjectRequestManifest(options.manifest);
  const now = options.now ?? new Date();
  const withinDays = options.withinDays ?? 7;
  const cutoff = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000).toISOString();
  const listed = (await options.store.listOpen()).filter((request) => effectiveDueAt(request) <= cutoff || request.notifiedAt === null);
  const email = reminderEmail(manifest, listed, { now, withinDays });
  if (email === null) return { listed: [], sent: false };
  await options.sender.send({ to: options.notify ?? manifest.notify, from: options.from, subject: email.subject, text: email.text });
  return { listed, sent: true };
}

export interface SweepOptions {
  store: SubjectRequestStore;
  /** "<n>d" or "<n>y": the manifest's `retention` (`subjectRequests.retention`). */
  retention: string;
  now?: Date;
}

/**
 * Deletes the requests that were closed longer ago than `retention`, and the confirmation
 * rate-limit windows that have ended; resolves to how many requests. Open requests are never
 * deleted.
 */
export async function sweepClosedRequests(options: SweepOptions): Promise<number> {
  const now = options.now ?? new Date();
  await options.store.deleteExpiredConfirmationSlots(new Date(now.getTime() - CONFIRMATION_RATE_LIMIT_MS).toISOString());
  return options.store.deleteClosedBefore(retentionCutoff(options.retention, now).toISOString());
}

const SUBJECT_HASH = /^[0-9a-f]{64}$/;

/** A subject hash as given, or the hash of a consent id with the receipts' key. */
async function subjectHashOf(consentIdOrSubjectHash: string, hmacKey: string | Uint8Array | undefined): Promise<string> {
  if (SUBJECT_HASH.test(consentIdOrSubjectHash)) return consentIdOrSubjectHash;
  if (hmacKey === undefined) throw new Error('consent-kit: a consent id is hashed with the receipts\' HMAC key; pass { hmacKey }, or give the subject hash itself');
  return subjectHasher(hmacKey)(consentIdOrSubjectHash);
}

/**
 * The stored consent receipts of one browser, for answering an access request: by its consent
 * id (from the requester, or from the cookie of the request), hashed with the receipts' key, or
 * by the subject hash itself (a request record's `subjectHash`).
 */
export async function findReceipts(
  store: Pick<SubjectReceiptStore, 'listBySubject'>,
  consentIdOrSubjectHash: string,
  options: { hmacKey?: string | Uint8Array } = {},
): Promise<StoredReceipt[]> {
  return store.listBySubject(await subjectHashOf(consentIdOrSubjectHash, options.hmacKey));
}

/**
 * Deletes the consent receipts of one browser, for an erasure request; resolves to how many.
 * Receipts are the proof of consent (Art. 7(1) GDPR): decide first whether they are still
 * needed. The request handler never calls this.
 */
export async function eraseReceipts(
  store: Pick<SubjectReceiptStore, 'deleteBySubject'>,
  consentIdOrSubjectHash: string,
  options: { hmacKey?: string | Uint8Array } = {},
): Promise<number> {
  return store.deleteBySubject(await subjectHashOf(consentIdOrSubjectHash, options.hmacKey));
}
