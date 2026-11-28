export { run, EXIT_FAILED, EXIT_OK, EXIT_USAGE, type AuditModule, type Output, type RunOptions } from './cli.ts';

// What a site's build script needs, so that installing `@consent-kit/cli` alone is enough:
// parse the registry, write the consent-gated tags, and (for setups that do not use
// `consent-kit build`) produce the guard and the Content-Security-Policy directly.
// `parseRegistry` here resolves presets against the built-in catalogue, as the CLI does.
export { parseRegistry } from '@consent-kit/presets';
export type { Registry } from '@consent-kit/schema';
export {
  consentEmbed,
  consentScriptTag,
  contentSecurityPolicy,
  describeCspDeviations,
  guardManifest,
  type ConsentEmbedOptions,
  type ContentSecurityPolicy,
  type ContentSecurityPolicyOptions,
  type CspDeviation,
} from '@consent-kit/compiler';
export { renderInlineGuard, type GuardMode, type InlineGuardOptions } from '@consent-kit/guard';

export { analyse, makeLock, INITIAL_REVISION } from './report.ts';
export type {
  Acknowledgement,
  Analysis,
  AnalysisInput,
  CheckReport,
  Finding,
  LockFile,
  ReportedChange,
  ReviewFile,
} from './report.ts';
export { buildOutputs, headersFile, planWrites, DEFAULT_GUARD_MODE, DEFAULT_OUT_DIR, GUARD_MODES, RECEIPTS_MANIFEST_FILE } from './build.ts';
export type { BuildOptions, FileStatus } from './build.ts';
export { DEFAULT_REGISTRY_FILE, LOCK_FILE, REVIEW_FILE } from './files.ts';
export { renderChangelogEntry, renderCheck, renderDiff, renderValidationErrors } from './render.ts';
