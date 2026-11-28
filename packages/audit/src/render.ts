import { describeCspDeviations } from '@consent-kit/compiler';
import { describePresets } from '@consent-kit/presets';
import type { AuditReport, CheckResult } from './types.ts';

const LABEL: Record<CheckResult['status'], string> = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', skipped: 'SKIP' };

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The report as plain text lines, one block per check, findings indented under it. */
export function renderReport(report: AuditReport): string[] {
  const lines = [`consent-kit audit of ${report.url}`, `Pages: ${report.pages.join(', ')}${report.strict ? '  (strict)' : ''}`, ''];
  // An opt-out from consent receipts is stated before anything else: the audit cannot vouch for a record that is not kept.
  const receipts = report.receipts;
  if (receipts && 'optOut' in receipts) {
    lines.push(`CONSENT RECEIPTS NOT KEPT: the registry opts out. Reason given: ${receipts.optOut.reason}`, '');
  }
  for (const check of report.checks) {
    lines.push(`${LABEL[check.status]}  ${check.title}${check.note ? ` (${check.note})` : ''}`);
    for (const finding of check.findings) {
      const [first, ...rest] = finding.message.split('\n');
      lines.push(`      ${finding.severity === 'error' ? 'error  ' : 'warning'}  ${first}`);
      // Continuation lines (a registry entry to paste) keep their own indentation.
      for (const line of rest) lines.push(`                 ${line}`);
    }
  }

  const { coverage, summary } = report;
  const declared = coverage.exercised.length + coverage.unexercised.length;
  lines.push(
    '',
    `Coverage: ${coverage.exercised.length} of ${plural(declared, 'declared artefact')} observed` +
      `; ${coverage.undeclared.length} undeclared` +
      `; ${coverage.wrongPurpose.length} used without consent` +
      `; ${coverage.attributeDrift.length} with attribute drift.`,
  );
  if (coverage.unexercised.length > 0) lines.push(`Unexercised: ${coverage.unexercised.join(', ')}`);

  // Where the Content-Security-Policy generated from the registry is weaker than the strict default.
  const deviations = describeCspDeviations(report.csp?.deviations ?? []);
  lines.push(
    '',
    deviations.length === 0
      ? 'Content-Security-Policy (as generated from the registry): strict.'
      : `Content-Security-Policy (as generated from the registry): ${plural(deviations.length, 'deviation')} from strict`,
    ...deviations.map((line) => `  ${line}`),
  );

  // Local drift from the documented defaults of the presets the registry adopts.
  if (report.presets) {
    const presets = describePresets({ ...report.presets, warnings: [] });
    if (presets.length > 0) lines.push('', ...presets);
  }

  const parts = [plural(summary.passed, 'check') + ' passed'];
  if (summary.warned > 0) parts.push(`${summary.warned} with warnings`);
  if (summary.failed > 0) parts.push(`${summary.failed} failed`);
  if (summary.skipped > 0) parts.push(`${summary.skipped} skipped`);
  lines.push('', `${report.ok ? 'Audit passed' : 'Audit FAILED'}: ${parts.join(', ')} (${(report.durationMs / 1000).toFixed(1)}s).`);
  return lines;
}
