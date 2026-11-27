import { describe, expect, it } from 'vitest';
import { compareDurations, parseDuration } from './duration.ts';

describe('parseDuration', () => {
  it('parses the four retention forms', () => {
    expect(parseDuration('session')).toEqual({ form: 'session' });
    expect(parseDuration('until-withdrawn')).toEqual({ form: 'until-withdrawn' });
    expect(parseDuration('30d')).toEqual({ form: 'fixed', days: 30 });
    expect(parseDuration('30d-after-account-closed')).toEqual({
      form: 'after-event',
      days: 30,
      event: 'account-closed',
    });
  });

  it('returns undefined for anything else', () => {
    for (const bad of ['', '30', '30m', '1y', 'forever', '30d-after-', ' 30d', '-3d', '3.5d']) {
      expect(parseDuration(bad), bad).toBeUndefined();
    }
  });
});

describe('compareDurations (describes `after` relative to `before`)', () => {
  it.each([
    ['30d', '30d', 'equal'],
    ['30d', '90d', 'longer'],
    ['90d', '30d', 'shorter'],
    ['9d', '10d', 'longer'], // numeric, not lexicographic
    ['030d', '30d', 'equal'],
    ['session', '1d', 'longer'],
    ['365d', 'session', 'shorter'],
    ['session', 'until-withdrawn', 'longer'],
    ['until-withdrawn', 'session', 'shorter'],
    ['session', '30d-after-closed', 'longer'],
    ['30d-after-closed', '90d-after-closed', 'longer'],
    ['90d-after-closed', '30d-after-closed', 'shorter'],
  ] as const)('%s -> %s is %s', (before, after, expected) => {
    expect(compareDurations(before, after)).toBe(expected);
  });

  it.each([
    ['until-withdrawn', '30d'],
    ['30d', 'until-withdrawn'],
    ['30d-after-closed', '30d-after-signup'],
    ['90d-after-closed', '30d-after-signup'],
    ['30d', '30d-after-closed'],
    ['30d-after-closed', '30d'],
    ['until-withdrawn', '30d-after-closed'],
    ['30d', '2w'],
    ['nonsense', '30d'],
  ] as const)('%s -> %s is incomparable', (before, after) => {
    expect(compareDurations(before, after)).toBe('incomparable');
  });
});
