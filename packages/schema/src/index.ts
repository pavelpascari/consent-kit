export type * from './types.ts';
export type { RuleCode, ValidationError, ValidationResult } from './errors.ts';
export { RULES } from './errors.ts';
export { registrySchema } from './schema.ts';
export { parseRegistry, validateRegistry, type ValidateOptions } from './validate.ts';
export * from './presets/index.ts';
export { VAGUE_PURPOSE_PHRASES, VAGUE_REASON_PHRASES, matchVaguePhrase, matchVagueReason } from './vague.ts';
export {
  COOKIE_DURATION_PATTERN,
  CSP_DIRECTIVES,
  EEA_COUNTRIES,
  ID_PATTERN,
  RETENTION_PATTERN,
  isAbsoluteUrl,
  isCspSource,
  locateUrl,
  pathCovers,
  type UrlLocation,
} from './formats.ts';
export * from './diff/index.ts';
