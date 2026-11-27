import type { AppliedPreset, OverrideRecord, PresetReport } from '@consent-kit/schema';

const show = (value: unknown) => (value === undefined ? '(not set)' : JSON.stringify(value));

/** One line per adopted preset: what it is, where it went, and how far it can be trusted. */
export function describeApplied(applied: AppliedPreset): string {
  const flags: string[] = [];
  if (applied.synthetic) flags.push('synthetic');
  if (applied.status === 'draft') flags.push('DRAFT: not yet verified against the live vendor');
  if (applied.unverified.length > 0) flags.push(`${applied.unverified.length} unverified fact${applied.unverified.length === 1 ? '' : 's'}: ${applied.unverified.join(', ')}`);
  return (
    `${applied.preset}@${applied.version} -> processor "${applied.processor.id}", artefacts ${applied.artefacts.map((artefact) => artefact.id).join(', ') || '(none)'}` +
    (flags.length > 0 ? `  [${flags.join('; ')}]` : '')
  );
}

/** One line per override: local drift from the preset's documented default. */
export function describeOverride(override: OverrideRecord): string {
  const from = `${override.preset}@${override.version}`;
  const source = override.source !== undefined ? `; documented at ${override.source}` : '';
  if (override.change === 'excluded') return `${override.target} "${override.id}" of ${from} is documented by the preset but excluded here${source}`;
  return `${override.target} "${override.id}" ${override.field}: ${show(override.local)} here, ${show(override.documented)} in ${from}${source}`;
}

/**
 * The preset section of a report, as text lines: empty when no preset is used.
 * `consent-kit check` and the audit print the same lines.
 */
export function describePresets(report: PresetReport | undefined): string[] {
  if (report === undefined || report.applied.length === 0) return [];
  const lines = ['Presets:', ...report.applied.map((applied) => `  ${describeApplied(applied)}`)];
  if (report.overrides.length > 0) {
    lines.push(`Local overrides of preset defaults (${report.overrides.length}):`, ...report.overrides.map((override) => `  ${describeOverride(override)}`));
  }
  return lines;
}
