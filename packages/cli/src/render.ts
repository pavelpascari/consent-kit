import { describeCspDeviations } from '@consent-kit/compiler';
import { describePresets } from '@consent-kit/presets';
import type { Classification, Consequence } from '@consent-kit/schema';
import type { CheckReport, Finding, ReportedChange } from './report.ts';

/** Text styling. `plain` is used whenever stdout is not a TTY or `NO_COLOR` is set. */
export interface Painter {
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  yellow(text: string): string;
  green(text: string): string;
}

const identity = (text: string) => text;
export const plain: Painter = { bold: identity, dim: identity, red: identity, yellow: identity, green: identity };

const ansi = (open: number, close: number) => (text: string) => `\u001b[${open}m${text}\u001b[${close}m`;
export const coloured: Painter = {
  bold: ansi(1, 22),
  dim: ansi(2, 22),
  red: ansi(31, 39),
  yellow: ansi(33, 39),
  green: ansi(32, 39),
};

/** Most severe first: the order the groups are printed in. */
const GROUPS: readonly { classification: Classification; heading: string }[] = [
  { classification: 'needs_review', heading: 'Needs review (blocks the build until a person acknowledges it)' },
  { classification: 'material', heading: 'Material (purpose version bump required)' },
  { classification: 'needs_confirmation', heading: 'Needs confirmation (presumed not material)' },
  { classification: 'not_material', heading: 'Not material' },
];

const CONSEQUENCES: Record<Consequence, string> = {
  human_review: 'human review',
  reconsent: 're-consent',
  notice_update: 'notice update',
  confirmation: 'confirmation',
  changelog: 'changelog only',
};

const VALUE_WIDTH = 100;

/** One line per validation error: `file:line:col  rule  message`. */
export function renderValidationErrors(report: CheckReport, paint: Painter = plain): string[] {
  return report.validationErrors.map((error) => {
    let location = report.registry;
    if (error.line !== undefined) location += `:${error.line}:${error.column ?? 1}`;
    return `${location}  ${paint.red(error.rule)}  ${error.message}`;
  });
}

/** The diff against the lock, grouped by classification. Expects a report of a valid registry. */
export function renderDiff(report: CheckReport, paint: Painter = plain): string[] {
  if (report.firstRelease) {
    return [
      `No ${report.lock.path}: nothing has been released yet.`,
      report.consentPurposes.length === 0
        ? `The first release will be revision ${report.revision.pending}. No purpose asks for consent, so no visitor is asked anything.`
        : `The first release will be revision ${report.revision.pending}; every visitor is asked for the first time.`,
    ];
  }
  const since = `revision ${report.lock.revision} (released ${report.lock.releasedAt})`;
  if (report.changes.length === 0) {
    return [
      report.unreleasedChanges
        ? `No classified changes since ${since}; only purpose versions or unclassified details differ.`
        : `No changes since ${since}.`,
    ];
  }

  const lines = [`Changes since ${since}:`];
  for (const group of GROUPS) {
    const changes = report.changes.filter((change) => change.classification === group.classification);
    if (changes.length === 0) continue;
    lines.push('', paint.bold(`${group.heading}: ${changes.length}`));
    for (const change of changes) lines.push(...renderChange(change, paint));
  }
  lines.push('', revisionSentence(report));
  return lines;
}

function renderChange(change: ReportedChange, paint: Painter): string[] {
  const flags: string[] = [];
  if (change.escalated) flags.push(`escalated from ${change.defaultClassification}`);
  if (change.acknowledgement === 'acknowledged') flags.push(paint.green('acknowledged'));
  if (change.acknowledgement === 'missing') flags.push(paint.red('not acknowledged'));
  const lines = [`  ${change.key}${flags.length > 0 ? `  [${flags.join(', ')}]` : ''}`];
  lines.push(paint.dim(`      ${formatValue(change.before)} -> ${formatValue(change.after)}`));
  if (change.note !== undefined) lines.push(paint.dim(`      note: ${change.note}`));
  if (change.affectedPurposes.length === 0) lines.push('      affects no purpose');
  for (const purpose of change.affectedPurposes) {
    lines.push(`      ${purpose.id} (${purpose.basis}): ${CONSEQUENCES[purpose.consequence]}`);
  }
  return lines;
}

function formatValue(value: unknown): string {
  if (value === undefined) return '(none)';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > VALUE_WIDTH ? `${text.slice(0, VALUE_WIDTH - 3)}...` : text;
}

/** Whether visitors are re-asked, and what happens to the revision. */
export function revisionSentence(report: CheckReport): string {
  const { released, pending } = report.revision;
  if (report.consentPurposes.length === 0) return `Revision ${pending}: no purpose asks for consent, so no visitor is asked anything.`;
  if (report.firstRelease) return `Revision ${pending}: every visitor is asked for the first time.`;
  return report.reconsentRequired
    ? `Visitors will be asked to consent again: revision ${released} -> ${pending}.`
    : `Visitors will not be asked again: revision stays at ${pending}.`;
}

export function renderFindings(report: CheckReport, paint: Painter = plain): string[] {
  const line = (label: string, finding: Finding) => `${label}  ${finding.code}  ${finding.message}`;
  return [
    ...report.errors.map((finding) => line(paint.red('error'), finding)),
    ...report.warnings.map((finding) => line(paint.yellow('warning'), finding)),
  ];
}

/** Full `check` output: validation errors, or the diff followed by findings and a verdict. */
export function renderCheck(report: CheckReport, paint: Painter = plain): string[] {
  if (report.validationErrors.length > 0) {
    const count = report.validationErrors.length;
    return [
      ...renderValidationErrors(report, paint),
      '',
      paint.red(`check failed: ${plural(count, 'validation error')} in ${report.registry}`),
    ];
  }
  const lines = [...renderDiff(report, paint)];
  // Informational: which presets expanded into the registry, and where it departs from their documented defaults.
  const presets = describePresets({ ...report.presets, warnings: [] });
  if (presets.length > 0) lines.push('', ...presets);
  // Informational too: where the generated Content-Security-Policy is weaker than the strict default, and why.
  const deviations = describeCspDeviations(report.csp?.deviations ?? []);
  if (deviations.length > 0) {
    lines.push('', `Content-Security-Policy: ${plural(deviations.length, 'deviation')} from strict`, ...deviations.map((line) => `  ${line}`));
  }
  const findings = renderFindings(report, paint);
  if (findings.length > 0) lines.push('', ...findings);
  lines.push('', verdict(report, paint));
  return lines;
}

function verdict(report: CheckReport, paint: Painter): string {
  const warnings = report.warnings.length > 0 ? `, ${plural(report.warnings.length, 'warning')}` : '';
  return report.ok
    ? paint.green(`check passed${warnings}`)
    : paint.red(`check failed: ${plural(report.errors.length, 'error')}${warnings}`);
}

/** What `release` prints: a changelog entry for the release it just wrote. */
export function renderChangelogEntry(report: CheckReport, releasedAt: string, paint: Painter = plain): string[] {
  const lines = [paint.bold(`Released revision ${report.revision.pending} on ${releasedAt}`), `Policy hash: ${report.policyHash}`, ''];
  if (report.firstRelease) {
    lines.push('First release. Every visitor is asked for the first time.');
    return lines;
  }
  const changes = renderDiff(report, paint);
  // The heading line already says which release this is measured against.
  lines.push(...changes);
  if (report.changes.length === 0) lines.push(revisionSentence(report));
  return lines;
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
