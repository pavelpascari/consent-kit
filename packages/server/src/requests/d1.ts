import { changesOf, type D1DatabaseLike } from '../d1.ts';
import type { SubjectRequestRecord, SubjectRequestStore } from './store.ts';

/** The table `migrations/0002_subject_requests.sql` creates. */
export const SUBJECT_REQUESTS_TABLE = 'subject_requests';

const COLUMNS = [
  'id',
  'type',
  'email',
  'email_hash',
  'subject_hash',
  'details',
  'locale',
  'policy_hash',
  'received_at',
  'due_at',
  'extended_due_at',
  'extension_reason',
  'status',
  'confirmed_at',
  'closed_at',
  'outcome',
  'notified_at',
  'confirmation_sent_at',
] as const;

type Row = Record<(typeof COLUMNS)[number], string | null>;

const T = SUBJECT_REQUESTS_TABLE;
const SELECT = `SELECT ${COLUMNS.join(', ')} FROM ${T}`;
const OPEN = `status <> 'closed'`;
export const CONFIRMATION_SLOTS_TABLE = 'subject_request_confirmation_slots';
const RESERVE = `INSERT INTO ${CONFIRMATION_SLOTS_TABLE} (rate_key, window_start, count) VALUES (?, ?, 1)
ON CONFLICT (rate_key) DO UPDATE SET
  count = CASE WHEN window_start <= ? THEN 1 ELSE count + 1 END,
  window_start = CASE WHEN window_start <= ? THEN ? ELSE window_start END
WHERE window_start <= ? OR count < ?`;
const EXPIRE = `DELETE FROM ${CONFIRMATION_SLOTS_TABLE} WHERE rate_key <> '*' AND window_start <= ?`;

function toRow(record: SubjectRequestRecord): unknown[] {
  return [
    record.id,
    record.type,
    record.email,
    record.emailHash,
    record.subjectHash,
    record.details,
    record.locale,
    record.policyHash,
    record.receivedAt,
    record.dueAt,
    record.extendedDueAt,
    record.extensionReason,
    record.status,
    record.confirmedAt,
    record.closedAt,
    record.outcome,
    record.notifiedAt,
    record.confirmationSentAt,
  ];
}

function fromRow(row: Row): SubjectRequestRecord {
  return {
    id: row.id as string,
    type: row.type as SubjectRequestRecord['type'],
    email: row.email as string,
    emailHash: row.email_hash as string,
    subjectHash: row.subject_hash,
    details: row.details,
    locale: row.locale as string,
    policyHash: row.policy_hash as string,
    receivedAt: row.received_at as string,
    dueAt: row.due_at as string,
    extendedDueAt: row.extended_due_at,
    extensionReason: row.extension_reason,
    status: row.status as SubjectRequestRecord['status'],
    confirmedAt: row.confirmed_at,
    closedAt: row.closed_at,
    outcome: row.outcome,
    notifiedAt: row.notified_at,
    confirmationSentAt: row.confirmation_sent_at,
  };
}

/**
 * A `SubjectRequestStore` over a D1 database migrated with `migrations/0002_subject_requests.sql`.
 * Every update names the progress columns only and skips closed requests; the migration's
 * triggers refuse anything else.
 */
export function createD1SubjectRequestStore(db: D1DatabaseLike): SubjectRequestStore {
  const all = async (query: string, ...values: unknown[]) => (await db.prepare(query).bind(...values).all<Row>()).results.map(fromRow);
  const change = async (query: string, ...values: unknown[]) => changesOf(await db.prepare(query).bind(...values).run());
  return {
    async create(record) {
      await db.prepare(`INSERT INTO ${T} (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`).bind(...toRow(record)).run();
    },
    async getById(id) {
      return (await all(`${SELECT} WHERE id = ?`, id))[0] ?? null;
    },
    async confirm(id, at) {
      return (await change(`UPDATE ${T} SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND status = 'received'`, at, id)) > 0;
    },
    async markNotified(id, at) {
      return (await change(`UPDATE ${T} SET notified_at = ? WHERE id = ? AND ${OPEN}`, at, id)) > 0;
    },
    async markConfirmationSent(id, at) {
      return (await change(`UPDATE ${T} SET confirmation_sent_at = ? WHERE id = ? AND ${OPEN}`, at, id)) > 0;
    },
    // One statement: of concurrent calls, only those whose upsert changes the row win.
    async reserveConfirmationSlot(key, slot) {
      await change(EXPIRE, slot.windowStart);
      return (await change(RESERVE, key, slot.at, slot.windowStart, slot.windowStart, slot.at, slot.windowStart, slot.cap)) > 0;
    },
    async releaseConfirmationSlot(key, at) {
      await change(`DELETE FROM ${CONFIRMATION_SLOTS_TABLE} WHERE rate_key = ? AND window_start = ? AND count = 1`, key, at);
    },
    deleteExpiredConfirmationSlots: (windowStart) => change(EXPIRE, windowStart),
    async extend(id, extension) {
      return (await change(`UPDATE ${T} SET extended_due_at = ?, extension_reason = ? WHERE id = ? AND ${OPEN}`, extension.dueAt, extension.reason, id)) > 0;
    },
    async close(id, closing) {
      return (await change(`UPDATE ${T} SET status = 'closed', closed_at = ?, outcome = ? WHERE id = ? AND ${OPEN}`, closing.at, closing.outcome, id)) > 0;
    },
    listOpen: () => all(`${SELECT} WHERE ${OPEN} ORDER BY received_at, id`),
    listDueBefore: (at) => all(`${SELECT} WHERE ${OPEN} AND coalesce(extended_due_at, due_at) <= ? ORDER BY received_at, id`, at),
    deleteClosedBefore: (at) => change(`DELETE FROM ${T} WHERE status = 'closed' AND closed_at < ?`, at),
  };
}
