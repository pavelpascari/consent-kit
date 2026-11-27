import { describe, expect, it } from 'vitest';
import { compareWeight, composite, contrastRatio, effectiveBackground, parseColor, weightMetrics, type ButtonMeasure } from './ux.ts';

const TOLERANCES = { size: 0.25, contrast: 0.25 };
const BANNER = ['rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)'];

function button(partial: Partial<ButtonMeasure> = {}): ButtonMeasure {
  return {
    label: 'Accept all',
    width: 160,
    height: 42,
    fontSize: 13,
    color: 'rgb(255, 255, 255)',
    backgrounds: ['rgb(48, 54, 60)', ...BANNER],
    opacity: 1,
    ...partial,
  };
}

describe('parseColor', () => {
  it('reads what getComputedStyle returns', () => {
    expect(parseColor('rgb(48, 54, 60)')).toEqual({ r: 48, g: 54, b: 60, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor('rgb(10 20 30 / 25%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
    expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#30363c80')?.a).toBeCloseTo(0.5, 2);
  });

  it('returns null for what it cannot read', () => {
    expect(parseColor('oklch(0.7 0.1 200)')).toBeNull();
    expect(parseColor('rgb(1, 2)')).toBeNull();
    expect(parseColor('')).toBeNull();
  });
});

describe('colour maths', () => {
  it('composites a translucent layer over an opaque one', () => {
    expect(composite({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 })).toEqual({ r: 127.5, g: 127.5, b: 127.5, a: 1 });
  });

  it('resolves a stack of backgrounds over a white page, innermost first', () => {
    expect(effectiveBackground(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(effectiveBackground(['rgba(0, 0, 0, 0)', 'rgb(13, 17, 23)', 'rgb(255, 255, 255)'])).toEqual({ r: 13, g: 17, b: 23, a: 1 });
    expect(effectiveBackground(['not-a-colour', 'rgb(1, 2, 3)'])).toEqual({ r: 1, g: 2, b: 3, a: 1 });
  });

  it('computes WCAG contrast ratios', () => {
    const black = { r: 0, g: 0, b: 0, a: 1 };
    const white = { r: 255, g: 255, b: 255, a: 1 };
    expect(contrastRatio(black, white)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, black)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBe(1);
    // #767676 on white is the textbook 4.54:1.
    expect(contrastRatio({ r: 118, g: 118, b: 118, a: 1 }, white)).toBeCloseTo(4.54, 2);
  });
});

describe('weightMetrics', () => {
  it('measures the label against the button and the button against its surroundings', () => {
    const metrics = weightMetrics(button());
    expect(metrics.area).toBe(160 * 42);
    expect(metrics.textContrast).toBeGreaterThan(10);
    expect(metrics.prominence).toBeCloseTo(metrics.textContrast, 5);
  });

  it('gives a transparent button no prominence', () => {
    expect(weightMetrics(button({ backgrounds: ['rgba(0, 0, 0, 0)', ...BANNER], color: 'rgb(48, 54, 60)' })).prominence).toBe(1);
  });

  it('fades a button by its own opacity', () => {
    const solid = weightMetrics(button());
    const faded = weightMetrics(button({ opacity: 0.4 }));
    expect(faded.prominence).toBeLessThan(solid.prominence);
    expect(faded.textContrast).toBeLessThan(solid.textContrast);
  });
});

describe('compareWeight', () => {
  it('accepts two buttons that differ only in their label', () => {
    const result = compareWeight(button(), button({ label: 'Reject all', width: 156 }), TOLERANCES);
    expect(result).toMatchObject({ equal: true, differences: [] });
  });

  it('accepts differences inside the tolerance and rejects them just outside', () => {
    expect(compareWeight(button(), button({ width: 160 * 0.76 }), TOLERANCES).equal).toBe(true);
    const narrow = compareWeight(button(), button({ label: 'Reject all', width: 160 * 0.74 }), TOLERANCES);
    expect(narrow.equal).toBe(false);
    expect(narrow.differences).toEqual(['area: "Accept all" 6720px² vs "Reject all" 4973px² (ratio 0.74, must be at least 0.75)']);
  });

  it('rejects a smaller Reject button', () => {
    const result = compareWeight(button(), button({ label: 'Reject all', height: 28, fontSize: 9 }), TOLERANCES);
    expect(result.differences.map((d) => d.split(':')[0])).toEqual(['area', 'height', 'font size']);
  });

  it('rejects a ghost Reject button next to a solid Accept', () => {
    const ghost = button({ label: 'Reject all', backgrounds: ['rgba(0, 0, 0, 0)', ...BANNER], color: 'rgb(48, 54, 60)' });
    const result = compareWeight(button(), ghost, TOLERANCES);
    expect(result.equal).toBe(false);
    expect(result.differences).toHaveLength(1);
    expect(result.differences[0]).toMatch(/^contrast against the banner: "Accept all" 12\.\d\d:1 vs "Reject all" 1\.00:1/);
  });

  it('rejects a low-contrast Reject label', () => {
    const grey = button({ label: 'Reject all', color: 'rgb(120, 126, 132)' });
    expect(compareWeight(button(), grey, TOLERANCES).differences.map((d) => d.split(':')[0])).toEqual(['label contrast']);
  });

  it('is symmetric: a de-emphasised Accept fails too', () => {
    expect(compareWeight(button({ height: 20 }), button(), TOLERANCES).equal).toBe(false);
  });

  it('follows the configured tolerances', () => {
    const smaller = button({ label: 'Reject all', width: 100 });
    expect(compareWeight(button(), smaller, TOLERANCES).equal).toBe(false);
    expect(compareWeight(button(), smaller, { size: 0.5, contrast: 0.25 }).equal).toBe(true);
  });
});
