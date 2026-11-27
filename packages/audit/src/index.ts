export { runAudit } from './audit.ts';
export { renderReport } from './render.ts';
export { runPresetFixture, type PresetFixtureOptions, type PresetFixtureResult } from './preset-fixture.ts';
export { run, helpText, EXIT_FAILED, EXIT_OK, EXIT_USAGE, type CliIo } from './cli.ts';
export { DEFAULT_SELECTORS } from './banner.ts';
export { DEFAULT_TOLERANCES } from './analysis.ts';
export { CHECK_IDS, CHECK_TITLES } from './types.ts';
export type {
  AuditOptions,
  AuditReport,
  CheckId,
  CheckResult,
  Coverage,
  ExerciseContext,
  Finding,
  FindingCode,
  GuardStatus,
  Observation,
  PolicyViolation,
  ObservedCookie,
  ObservedKind,
  Selectors,
  Tolerances,
} from './types.ts';
