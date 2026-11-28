/** Calendar arithmetic for due dates and retention, in UTC. */

/**
 * `date` plus `months` calendar months: the same day of the month, or the last day of the
 * target month when it is shorter (31 January + 1 month = 28 or 29 February). This is how
 * Art. 12(3) GDPR's "within one month of receipt" is counted under Regulation 1182/71 on time
 * limits. Negative `months` go back.
 */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

/** When a request received at `receivedAt` must be answered: one calendar month later. */
export function dueDate(receivedAt: Date): Date {
  return addMonths(receivedAt, 1);
}

const RETENTION = /^([1-9][0-9]*)([dy])$/;

/**
 * The moment before which a request closed at that moment is past `retention` ("<n>d" or
 * "<n>y", calendar years) when it is `now`. Throws on any other retention.
 */
export function retentionCutoff(retention: string, now: Date): Date {
  const match = RETENTION.exec(retention);
  if (!match) throw new Error(`consent-kit: retention ${JSON.stringify(retention)} is not "<n>d" or "<n>y"`);
  const count = Number(match[1]);
  if (match[2] === 'd') return new Date(now.getTime() - count * 24 * 60 * 60 * 1000);
  return addMonths(now, -12 * count);
}

/** `YYYY-MM-DD` of an instant, in UTC. */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
