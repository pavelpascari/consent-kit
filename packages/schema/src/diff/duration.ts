/**
 * Retention and cookie-lifetime comparison.
 *
 * Grammar (the registry's): "session", "until-withdrawn", "<n>d", "<n>y", "<n>d-after-<event>",
 * "<n>y-after-<event>", and "persistent" (storage artefacts only: kept until deleted).
 * Years are calendar years: legal retention periods are mostly stated in years, and "3y" is
 * not the same as "1095d" across a leap day. Cookie and storage lifetimes stay in days.
 * Anything else does not parse, and an unparsed value is never comparable.
 */

export type ParsedDuration =
  | { form: 'session' }
  | { form: 'until-withdrawn' }
  | { form: 'persistent' }
  | { form: 'fixed'; days: number }
  | { form: 'years'; years: number }
  | { form: 'after-event'; days: number; event: string }
  | { form: 'years-after-event'; years: number; event: string };

/** How `after` relates to `before`. `incomparable` means the compiler cannot prove either direction. */
export type DurationComparison = 'equal' | 'shorter' | 'longer' | 'incomparable';

const DURATION = /^([0-9]+)([dy])(?:-after-(.+))?$/;

export function parseDuration(value: string): ParsedDuration | undefined {
  if (value === 'session') return { form: 'session' };
  if (value === 'until-withdrawn') return { form: 'until-withdrawn' };
  if (value === 'persistent') return { form: 'persistent' };
  const match = DURATION.exec(value);
  if (!match) return undefined;
  const count = Number(match[1]);
  if (!Number.isSafeInteger(count)) return undefined;
  const event = match[3];
  if (match[2] === 'y') return event === undefined ? { form: 'years', years: count } : { form: 'years-after-event', years: count, event };
  return event === undefined ? { form: 'fixed', days: count } : { form: 'after-event', days: count, event };
}

/** The event a duration runs from, for the forms that have one. */
export function durationEvent(parsed: ParsedDuration | undefined): string | undefined {
  return parsed?.form === 'after-event' || parsed?.form === 'years-after-event' ? parsed.event : undefined;
}

/**
 * Compares two durations.
 *
 * - `session` is shorter than every other form.
 * - `persistent` is longer than every other form.
 * - Fixed durations compare numerically, as do event-relative durations on the same event.
 *   Years against days compare only where every calendar year settles it: `n` years are at
 *   least 365·n and at most 366·n days, so "1y" is longer than "364d", shorter than "367d" and
 *   incomparable with "365d" and "366d".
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
  if (a.form === 'until-withdrawn' || b.form === 'until-withdrawn') return 'incomparable';
  if (durationEvent(a) !== durationEvent(b)) return 'incomparable';
  const spanA = span(a);
  const spanB = span(b);
  if (spanA.min === spanB.min && spanA.max === spanB.max && spanA.exact === spanB.exact) return 'equal';
  if (spanB.min > spanA.max) return 'longer';
  if (spanB.max < spanA.min) return 'shorter';
  return 'incomparable';
}

/** The shortest and longest number of days a fixed or event-relative duration can be. */
function span(parsed: Exclude<ParsedDuration, { form: 'session' | 'persistent' | 'until-withdrawn' }>): { min: number; max: number; exact: 'days' | 'years' } {
  if (parsed.form === 'fixed' || parsed.form === 'after-event') return { min: parsed.days, max: parsed.days, exact: 'days' };
  return { min: parsed.years * 365, max: parsed.years * 366, exact: 'years' };
}
