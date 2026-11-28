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
  EMAIL_PATTERN,
  ID_PATTERN,
  MAX_EMAIL_LENGTH,
  RETENTION_PATTERN,
  SUBJECT_REQUEST_RETENTION_PATTERN,
  isAbsoluteUrl,
  isCspSource,
  locateUrl,
  pathCovers,
  type UrlLocation,
} from './formats.ts';
export * from './diff/index.ts';
export { sha256Hex } from './sha256.ts';
export {
  SUBJECT_REQUESTS_PURPOSE_ID,
  SUBJECT_REQUEST_CLOSED_EVENT,
  SUBJECT_REQUEST_DATA_CATEGORIES,
  SUBJECT_REQUEST_DATA_SUBJECT,
  SUBJECT_REQUEST_TYPES,
  subjectRequestPurpose,
  type BuiltInPurpose,
} from './subject-requests.ts';
export { MIN_PHONE_DIGITS, PHONE_PATTERN, REGISTER_TYPES, VAT_ID_PATTERN } from './imprint.ts';
