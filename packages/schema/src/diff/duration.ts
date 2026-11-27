/**
 * Retention and cookie-lifetime comparison.
 *
 * Grammar (the registry's): "session", "until-withdrawn", "<n>d", "<n>d-after-<event>", and
 * "persistent" (storage artefacts only: kept until deleted).
 * Anything else does not parse, and an unparsed value is never comparable.
 */

export type ParsedDuration =
  | { form: 'session' }
  | { form: 'until-withdrawn' }
  | { form: 'persistent' }
  | { form: 'fixed'; days: number }
  | { form: 'after-event'; days: number; event: string };

/** How `after` relates to `before`. `incomparable` means the compiler cannot prove either direction. */
export type DurationComparison = 'equal' | 'shorter' | 'longer' | 'incomparable';

const DURATION = /^([0-9]+)d(?:-after-(.+))?$/;

export function parseDuration(value: string): ParsedDuration | undefined {
  if (value === 'session') return { form: 'session' };
  if (value === 'until-withdrawn') return { form: 'until-withdrawn' };
  if (value === 'persistent') return { form: 'persistent' };
  const match = DURATION.exec(value);
  if (!match) return undefined;
  const days = Number(match[1]);
  if (!Number.isSafeInteger(days)) return undefined;
  const event = match[2];
  return event === undefined ? { form: 'fixed', days } : { form: 'after-event', days, event };
}

/**
 * Compares two durations.
 *
 * - `session` is shorter than every other form.
 * - `persistent` is longer than every other form.
 * - Fixed durations compare numerically, as do event-relative durations on the same event.
 * - `until-withdrawn` against a fixed or event-relative duration, a fixed duration against an
 *   event-relative one, and event-relative durations on different events are `incomparable`:
 *   which one ends first depends on facts the registry does not hold.
 */
export function compareDurations(before: string, after: string): DurationComparison {
  if (before === after) return 'equal';
  const a = parseDuration(before);
  const b = parseDuration(after);
  if (!a || !b) return 'incomparable';
  if (a.form === 'session' || b.form === 'session') {
    if (a.form === b.form) return 'equal';
    return a.form === 'session' ? 'longer' : 'shorter';
  }
  if (a.form === 'persistent' || b.form === 'persistent') {
    if (a.form === b.form) return 'equal';
    return a.form === 'persistent' ? 'shorter' : 'longer';
  }
  if (a.form === 'until-withdrawn' && b.form === 'until-withdrawn') return 'equal';
  if (a.form === 'fixed' && b.form === 'fixed') return byDays(a.days, b.days);
  if (a.form === 'after-event' && b.form === 'after-event' && a.event === b.event) {
    return byDays(a.days, b.days);
  }
  return 'incomparable';
}

function byDays(before: number, after: number): DurationComparison {
  if (after === before) return 'equal';
  return after > before ? 'longer' : 'shorter';
}
