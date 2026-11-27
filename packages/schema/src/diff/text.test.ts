import { describe, expect, it } from 'vitest';
import { isMeaningNeutral } from './text.ts';

describe('isMeaningNeutral', () => {
  it.each([
    ['We measure visits.', 'We measure visits'],
    ['We measure visits', '  we  measure\n visits '],
    ['We measure visits', 'WE MEASURE VISITS'],
    ['Visits, pages and referrers', 'Visits; pages - and referrers.'],
    ['non-essential cookies', 'non essential cookies'],
    ['“quoted” text', '"quoted" text'],
    ['Café', 'Café'], // same text, different Unicode normalisation
  ])('%j ~ %j', (a, b) => {
    expect(isMeaningNeutral(a, b)).toBe(true);
  });

  it.each([
    ['We measure visits', 'We measure visits and clicks'],
    ['We measure visits', 'We measure visit'],
    ['not able', 'notable'], // whitespace separates words; removing it is not neutral
    ['dont', "don't"],
    ['kept 30 days', 'kept 3.0 days'], // punctuation next to a digit can change a number
    ['kept 1.5 years', 'kept 15 years'],
    ['30-90 days', '3090 days'],
    ['up to 5 partners', 'up to -5 partners'],
    ['under 10%', 'under 10'], // symbols are not punctuation
    ['a + b', 'a b'],
  ])('%j is not neutral against %j', (a, b) => {
    expect(isMeaningNeutral(a, b)).toBe(false);
  });
});
