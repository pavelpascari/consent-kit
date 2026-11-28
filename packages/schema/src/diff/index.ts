export { changeKey, diffRegistry, nextRevision } from './diff.ts';
export { compareDurations, durationEvent, parseDuration } from './duration.ts';
export type { DurationComparison, ParsedDuration } from './duration.ts';
export {
  CHANGE_KINDS,
  CLASSIFICATIONS,
  isClassification,
  isMaterial,
  severity,
  strictest,
} from './model.ts';
export type {
  AffectedPurpose,
  Change,
  ChangeKind,
  Classification,
  ClassificationRule,
  Consequence,
  Overrides,
  RegistryDiff,
  RejectedOverride,
  VersionIssue,
} from './model.ts';
export { isMeaningNeutral, normalizeText } from './text.ts';
