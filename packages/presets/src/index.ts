import {
  parseRegistry as parseWith,
  validateRegistry as validateWith,
  type PresetCatalogue,
  type ValidationResult,
} from '@consent-kit/schema';
import { catalogue } from './catalogue/index.ts';

export { acmeAnalytics, catalogue, plausible } from './catalogue/index.ts';
export { adoptPreset, type AdoptOptions } from './host.ts';
export { bumpBetween, checkCatalogueHistory, checkPresetBump, type Bump, type BumpCheck } from './versioning.ts';
export { describeApplied, describeOverride, describePresets } from './describe.ts';
export { fillPlaceholders, presetOrigin, resolvePresets, selectPreset } from '@consent-kit/schema';
export type {
  AppliedPreset,
  OverrideRecord,
  PresetArtefact,
  PresetCatalogue,
  PresetDefinition,
  PresetFact,
  PresetFixture,
  PresetParameter,
  PresetPurposeSlot,
  PresetReport,
  PresetResolution,
  PresetUse,
  PresetWarning,
  RegistrySource,
} from '@consent-kit/schema';

export interface ParseOptions {
  /** Default: the built-in catalogue. */
  catalogue?: PresetCatalogue;
}

/**
 * `parseRegistry` of `@consent-kit/schema`, with the built-in preset catalogue:
 * a registry that adopts presets comes back expanded, as a plain `Registry`,
 * with `presets` saying which entries came from where and what was overridden.
 */
export function parseRegistry(yamlText: string, options: ParseOptions = {}): ValidationResult {
  return parseWith(yamlText, { presets: options.catalogue ?? catalogue });
}

/** `validateRegistry` of `@consent-kit/schema`, with the built-in preset catalogue. */
export function validateRegistry(input: unknown, options: ParseOptions = {}): ValidationResult {
  return validateWith(input, { presets: options.catalogue ?? catalogue });
}
