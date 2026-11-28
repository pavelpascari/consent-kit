import { contentSecurityPolicy, policySnapshot, releasedPolicy, type CspDeviation, type ReleasedPolicy } from '@consent-kit/compiler';
import {
  diffRegistry,
  nextRevision,
  type Change,
  type Overrides,
  type PresetReport,
  type Receipts,
  type Registry,
  type RegistryDiff,
  type RejectedOverride,
  type ValidationError,
  type ValidationResult,
  type VersionIssue,
} from '@consent-kit/schema';

/**
 * `privacy.lock.json`: the last released state, and the history of every release.
 * `lockVersion` 1 had no history; it is read as a history of its one release.
 */
export interface LockFile {
  lockVersion: 2;
  /** CookieConsent's single global re-consent counter as of this release. */
  revision: number;
  /** `policySnapshot(registry).hash` at release time. */
  policyHash: string;
  /** ISO 8601 timestamp of the release. */
  releasedAt: string;
  /**
   * Every release, oldest first; the last entry is this one. A release appends to it and
   * never rewrites an entry, so a diff of the lock shows one new entry per release. Receipt
   * endpoints keep accepting receipts for each of these policies (`receipts.manifest.gen.json`).
   */
  history: ReleasedPolicy[];
  /** The released registry in canonical form (`policySnapshot(registry).policy`). */
  registry: Registry;
}

/** `privacy.review.json`: what a person decided about the pending changes. */
export interface ReviewFile {
  /** Change key to classification. Passed to `diffRegistry`, which only honours escalations. */
  overrides: Overrides;
  /** Change keys a person has reviewed. Unblocks `needs_review`, confirms `needs_confirmation`. */
  acknowledged: readonly string[];
}

export const EMPTY_REVIEW: ReviewFile = { overrides: {}, acknowledged: [] };

/** The revision a project without a lock file starts from; its first release produces 1. */
export const INITIAL_REVISION = 0;

export type Acknowledgement = 'not_required' | 'acknowledged' | 'missing';

export interface ReportedChange extends Change {
  acknowledgement: Acknowledgement;
}

export interface Finding {
  /** Stable code, e.g. `version/missing_bump`, `review/unacknowledged`, `override/downgrade`. */
  code: string;
  message: string;
  /** The change key the finding is about, when there is one. */
  key?: string;
  /** The purpose the finding is about, when there is one. */
  purposeId?: string;
}

/** The `--json` output of `check` and `diff`. Additive changes only within one `reportVersion`. */
export interface CheckReport {
  reportVersion: 1;
  /** False when there is a validation error or any entry in `errors`. */
  ok: boolean;
  registry: string;
  lock: { path: string; exists: boolean; revision: number | null; policyHash: string | null; releasedAt: string | null };
  /** No lock file: nothing to diff against, everything is new. */
  firstRelease: boolean;
  /** Hash of the current registry. Null when it does not validate. */
  policyHash: string | null;
  /** True when the registry differs from the lock (or there is no lock). */
  unreleasedChanges: boolean;
  /** `pending` is the revision the next release will carry. Null when the registry does not validate. */
  revision: { released: number | null; pending: number | null };
  reconsentRequired: boolean;
  validationErrors: ValidationError[];
  changes: ReportedChange[];
  purposesNeedingBump: string[];
  missingVersionBumps: string[];
  unnecessaryBumps: string[];
  versionIssues: VersionIssue[];
  rejectedOverrides: RejectedOverride[];
  /** Everything that fails the check, apart from `validationErrors`. */
  errors: Finding[];
  warnings: Finding[];
  /**
   * The presets the registry adopts and every local override of a preset default.
   * Informational: overrides never fail the check. Empty lists when no preset is used.
   */
  presets: Pick<PresetReport, 'applied' | 'overrides'>;
  /**
   * How the generated Content-Security-Policy compares with the strict default: every
   * loosening the registry's `csp` section asks for, and every one the compiler had to
   * make, each with its reason. Informational: a deviation never fails the check (a new
   * one shows up in `changes` and needs a confirmation). Null when the registry does not validate.
   */
  csp: { level: 'strict' | 'loosened'; deviations: CspDeviation[] } | null;
  /**
   * The registry's `receipts` section: where proof of each consent decision goes, or the
   * opt-out with its reason (which is also a `receipts/opted-out` warning). Null when the
   * registry does not validate or has no section (it then has no consent purpose).
   */
  receipts: Receipts | null;
  /** Ids of the purposes whose lawful basis is consent. Empty: the site has no banner and nobody is asked. */
  consentPurposes: string[];
}

export interface AnalysisInput {
  /** Registry path as it should be shown to the user. */
  registryPath: string;
  lockPath: string;
  parsed: ValidationResult;
  lock: LockFile | null;
  review: ReviewFile;
}

export interface Analysis {
  report: CheckReport;
  /** Present when the registry validates. */
  registry?: Registry;
  /** The registry in canonical form: what a release stores in the lock. */
  policy?: Registry;
  /** Null on a first release. Absent when the registry does not validate. */
  diff?: RegistryDiff | null;
}

/** Everything `check` knows, from already-loaded inputs. Pure. */
export function analyse(input: AnalysisInput): Analysis {
  const { lock, review } = input;
  const report: CheckReport = {
    reportVersion: 1,
    ok: false,
    registry: input.registryPath,
    lock: {
      path: input.lockPath,
      exists: lock !== null,
      revision: lock?.revision ?? null,
      policyHash: lock?.policyHash ?? null,
      releasedAt: lock?.releasedAt ?? null,
    },
    firstRelease: lock === null,
    policyHash: null,
    unreleasedChanges: false,
    revision: { released: lock?.revision ?? null, pending: null },
    reconsentRequired: false,
    validationErrors: [],
    changes: [],
    purposesNeedingBump: [],
    missingVersionBumps: [],
    unnecessaryBumps: [],
    versionIssues: [],
    rejectedOverrides: [],
    errors: [],
    warnings: [],
    presets: { applied: [], overrides: [] },
    csp: null,
    receipts: null,
    consentPurposes: [],
  };

  if (!input.parsed.ok) {
    report.validationErrors = input.parsed.errors;
    return { report };
  }

  const registry = input.parsed.registry;
  const { policy, hash } = policySnapshot(registry);
  report.policyHash = hash;
  const { level, deviations } = contentSecurityPolicy(registry);
  report.csp = { level, deviations };
  report.receipts = registry.receipts ?? null;
  report.consentPurposes = registry.purposes.filter((purpose) => purpose.basis === 'consent').map((purpose) => purpose.id);
  if (registry.receipts !== undefined && 'optOut' in registry.receipts) {
    report.warnings.push({
      code: 'receipts/opted-out',
      message: `No consent receipts are kept: the registry opts out, so nothing proves what a visitor decided beyond the consent cookie in their own browser. Reason given: ${registry.receipts.optOut.reason} Declare "receipts: { endpoint: <path or https URL> }" once the site can store them.`,
    });
  }
  if (input.parsed.presets) {
    const { applied, overrides, warnings } = input.parsed.presets;
    report.presets = { applied, overrides };
    for (const warning of warnings) report.warnings.push({ code: warning.code, message: warning.message });
  }

  if (lock === null) {
    // Everything is new: every visitor is asked for the first time.
    report.unreleasedChanges = true;
    report.reconsentRequired = true;
    report.revision.pending = INITIAL_REVISION + 1;
    report.ok = true;
    return { report, registry, policy, diff: null };
  }

  const diff = diffRegistry(lock.registry, registry, review.overrides);
  const acknowledged = new Set(review.acknowledged);

  report.unreleasedChanges = hash !== lock.policyHash;
  report.revision.pending = nextRevision(lock.revision, diff);
  report.reconsentRequired = diff.reconsentRequired;
  report.changes = diff.changes.map((change) => ({
    ...change,
    acknowledgement: acknowledgementOf(change, acknowledged),
  }));
  report.purposesNeedingBump = diff.purposesNeedingBump;
  report.missingVersionBumps = diff.missingVersionBumps;
  report.unnecessaryBumps = diff.unnecessaryBumps;
  report.versionIssues = diff.versionIssues;
  report.rejectedOverrides = diff.rejectedOverrides;

  for (const issue of diff.versionIssues) {
    const finding: Finding = { code: `version/${issue.code}`, message: issue.message, purposeId: issue.purposeId };
    (issue.severity === 'error' ? report.errors : report.warnings).push(finding);
  }
  for (const change of report.changes) {
    if (change.acknowledgement !== 'missing') continue;
    report.errors.push(
      change.classification === 'needs_review'
        ? {
            code: 'review/unacknowledged',
            key: change.key,
            message: `"${change.key}" needs a human review and blocks the build. Once reviewed, add its key to "acknowledged" in privacy.review.json.`,
          }
        : {
            code: 'confirmation/unacknowledged',
            key: change.key,
            message: `"${change.key}" is presumed not material but nobody confirmed it. Add its key to "acknowledged" in privacy.review.json, or escalate it under "overrides".`,
          },
    );
  }
  for (const rejected of diff.rejectedOverrides) {
    report.warnings.push({ code: `override/${rejected.reason}`, key: rejected.key, message: rejectedOverrideMessage(rejected) });
  }
  const changeKeys = new Set(diff.changes.map((change) => change.key));
  for (const key of [...acknowledged].sort()) {
    if (changeKeys.has(key)) continue;
    report.warnings.push({
      code: 'acknowledgement/unknown_change',
      key,
      message: `"${key}" is acknowledged in privacy.review.json but no such change exists; remove it.`,
    });
  }
  if (policySnapshot(lock.registry).hash !== lock.policyHash) {
    report.warnings.push({
      code: 'lock/hash_mismatch',
      message: `The registry stored in ${input.lockPath} does not match its policyHash. The lock file is written by "consent-kit release" and should not be edited by hand.`,
    });
  }

  report.ok = report.errors.length === 0;
  return { report, registry, policy, diff };
}

function acknowledgementOf(change: Change, acknowledged: ReadonlySet<string>): Acknowledgement {
  if (change.classification !== 'needs_review' && change.classification !== 'needs_confirmation') return 'not_required';
  return acknowledged.has(change.key) ? 'acknowledged' : 'missing';
}

function rejectedOverrideMessage(rejected: RejectedOverride): string {
  const requested = JSON.stringify(rejected.requested);
  switch (rejected.reason) {
    case 'downgrade':
      return `Override ignored: "${rejected.key}" is ${rejected.current} and cannot be lowered to ${requested}. Overrides only escalate.`;
    case 'unknown_change':
      return `Override ignored: no change has the key "${rejected.key}".`;
    case 'invalid_classification':
      return `Override ignored: ${requested} (for "${rejected.key}") is not a classification.`;
  }
}

/** The lock a release of `policy` writes: `previous` (the lock it replaces) with this release appended to its history. */
export function makeLock(policy: Registry, policyHash: string, revision: number, releasedAt: Date, previous: LockFile | null = null): LockFile {
  const release = { revision, policyHash, releasedAt: releasedAt.toISOString() };
  return {
    lockVersion: 2,
    ...release,
    history: [...(previous?.history ?? []), releasedPolicy(policy, release)],
    registry: policy,
  };
}
