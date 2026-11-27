/** Pure logic for check 7: colours, WCAG contrast and the "equal visual weight" comparison. */
import type { Tolerances } from './types.ts';

export interface Rgba {
  r: number;
  g: number;
  b: number;
  /** 0..1 */
  a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

/** Parses what `getComputedStyle` returns: `rgb()` / `rgba()` (comma or space syntax), plus `#hex` and `transparent`. */
export function parseColor(css: string): Rgba | null {
  const value = css.trim().toLowerCase();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const channel = (at: number) => parseInt(full.slice(at, at + 2), 16);
    return { r: channel(0), g: channel(2), b: channel(4), a: full.length === 8 ? channel(6) / 255 : 1 };
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(value)?.[1];
  if (!rgb) return null;
  const parts = rgb.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const number = (part: string, scale: number) => (part.endsWith('%') ? (parseFloat(part) / 100) * scale : parseFloat(part));
  const [r, g, b] = [number(parts[0] as string, 255), number(parts[1] as string, 255), number(parts[2] as string, 255)];
  const a = parts[3] === undefined ? 1 : number(parts[3], 1);
  if (![r, g, b, a].every(Number.isFinite)) return null;
  return { r, g, b, a: Math.min(1, Math.max(0, a)) };
}

/** `top` painted over an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

/** The colour actually seen for a stack of backgrounds, innermost first, over a white page. Unparseable layers are skipped. */
export function effectiveBackground(layers: readonly string[]): Rgba {
  let colour = WHITE;
  for (const layer of [...layers].reverse()) {
    const parsed = parseColor(layer);
    if (parsed) colour = composite(parsed, colour);
  }
  return colour;
}

/** WCAG 2 relative luminance of an opaque colour. */
export function luminance(colour: Rgba): number {
  const channel = (value: number) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b);
}

/** WCAG 2 contrast ratio, 1 (identical) to 21 (black on white). */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** What the audit measures for one button in the page. */
export interface ButtonMeasure {
  label: string;
  width: number;
  height: number;
  /** Pixels. */
  fontSize: number;
  /** Computed text colour. */
  color: string;
  /** Computed background colours from the button outwards to the document root. */
  backgrounds: string[];
  /** The button's own opacity, 0..1. */
  opacity: number;
}

export interface WeightMetrics {
  area: number;
  height: number;
  fontSize: number;
  /** Contrast of the label against the button. */
  textContrast: number;
  /** Contrast of the button against what surrounds it: how much it stands out. */
  prominence: number;
}

export function weightMetrics(button: ButtonMeasure): WeightMetrics {
  const surround = effectiveBackground(button.backgrounds.slice(1));
  const own = parseColor(button.backgrounds[0] ?? 'transparent') ?? { r: 0, g: 0, b: 0, a: 0 };
  const background = composite({ ...own, a: own.a * button.opacity }, surround);
  const text = parseColor(button.color) ?? { r: 0, g: 0, b: 0, a: 1 };
  return {
    area: button.width * button.height,
    height: button.height,
    fontSize: button.fontSize,
    textContrast: contrastRatio(composite({ ...text, a: text.a * button.opacity }, background), background),
    prominence: contrastRatio(background, surround),
  };
}

export interface WeightComparison {
  equal: boolean;
  /** One sentence per metric that is out of tolerance. */
  differences: string[];
  accept: WeightMetrics;
  reject: WeightMetrics;
}

/**
 * "Equal visual weight" for Accept and Reject, as two tolerances:
 *
 *  - size: for area, height and font size, smaller / larger >= 1 - tolerances.size;
 *  - contrast: for the label-on-button contrast and for the button-on-banner
 *    contrast, lower / higher >= 1 - tolerances.contrast.
 *
 * Both directions fail: a de-emphasised Accept is as unequal as a de-emphasised Reject.
 */
export function compareWeight(accept: ButtonMeasure, reject: ButtonMeasure, tolerances: Pick<Tolerances, 'size' | 'contrast'>): WeightComparison {
  const a = weightMetrics(accept);
  const r = weightMetrics(reject);
  const differences: string[] = [];
  const check = (name: string, x: number, y: number, tolerance: number, format: (value: number) => string) => {
    const [low, high] = x <= y ? [x, y] : [y, x];
    if (high > 0 && low / high < 1 - tolerance) {
      differences.push(
        `${name}: "${accept.label}" ${format(x)} vs "${reject.label}" ${format(y)} ` +
          `(ratio ${(low / high).toFixed(2)}, must be at least ${(1 - tolerance).toFixed(2)})`,
      );
    }
  };
  const px = (value: number) => `${Math.round(value)}px`;
  const ratio = (value: number) => `${value.toFixed(2)}:1`;
  check('area', a.area, r.area, tolerances.size, (value) => `${Math.round(value)}px²`);
  check('height', a.height, r.height, tolerances.size, px);
  check('font size', a.fontSize, r.fontSize, tolerances.size, px);
  check('label contrast', a.textContrast, r.textContrast, tolerances.contrast, ratio);
  check('contrast against the banner', a.prominence, r.prominence, tolerances.contrast, ratio);
  return { equal: differences.length === 0, differences, accept: a, reject: r };
}
