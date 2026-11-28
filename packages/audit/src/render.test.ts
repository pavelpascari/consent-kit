import { describe, expect, it } from 'vitest';
import { renderReport } from './render.ts';
import { CHECK_IDS, CHECK_TITLES, type AuditReport, type CheckResult, type Finding } from './types.ts';

function report(overrides: Partial<Record<(typeof CHECK_IDS)[number], Partial<CheckResult>>> = {}, extra: Partial<AuditReport> = {}): AuditReport {
  const checks = CHECK_IDS.map((id): CheckResult => ({ id, title: CHECK_TITLES[id], status: 'pass', findings: [], durationMs: 10, ...overrides[id] }));
  const count = (status: CheckResult['status']) => checks.filter((check) => check.status === status).length;
  return {
    ok: count('fail') === 0,
    url: 'https://site.example/',
    pages: ['/', '/about'],
    strict: false,
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 5234,
    checks,
    coverage: { exercised: ['a', 'b'], unexercised: [], undeclared: [], wrongPurpose: [], attributeDrift: [] },
    summary: { passed: count('pass'), warned: count('warn'), failed: count('fail'), skipped: count('skipped') },
    csp: { level: 'strict', deviations: [] },
    receipts: { endpoint: '/consent-receipts' },
    ...extra,
  };
}

describe('renderReport', () => {
  it('prints one line per check and a verdict for a clean run', () => {
    expect(renderReport(report())).toEqual([
      'consent-kit audit of https://site.example/',
      'Pages: /, /about',
      '',
      'PASS  1. Pre-consent silence',
      'PASS  2. Reject means reject',
      'PASS  3. Grant activates exactly what is declared',
      'PASS  4. Withdrawal cleans up',
      'PASS  5. GPC honoured',
      'PASS  6. Undeclared drift',
      'PASS  7. Banner UX',
      'PASS  Consent receipts: one per decision',
      'PASS  Subject requests reachable',
      'PASS  Coverage: attribute drift',
      'PASS  Coverage: unexercised declarations',
      'PASS  Setup: runtime guard installed',
      'PASS  Setup: no Content-Security-Policy violations in the page itself',
      '',
      'Coverage: 2 of 2 declared artefacts observed; 0 undeclared; 0 used without consent; 0 with attribute drift.',
      '',
      'Content-Security-Policy (as generated from the registry): strict.',
      '',
      'Audit passed: 13 checks passed (5.2s).',
    ]);
  });

  it('states an opt-out from consent receipts, with its reason, before any check', () => {
    const optOut: Finding = { severity: 'warning', code: 'receipts-opted-out', message: 'NOT CHECKED: the registry opts out of consent receipts.' };
    const lines = renderReport(
      report({ 'consent-receipts': { status: 'warn', findings: [optOut] } }, { receipts: { optOut: { reason: 'The parent site records every decision, ticket PRIV-12.' } } }),
    );
    expect(lines.slice(2, 6)).toEqual(['', 'CONSENT RECEIPTS NOT KEPT: the registry opts out. Reason given: The parent site records every decision, ticket PRIV-12.', '', 'PASS  1. Pre-consent silence']);
    expect(lines).toContain('WARN  Consent receipts: one per decision');
    // An endpoint is the normal case: nothing extra.
    expect(renderReport(report()).some((line) => line.includes('NOT KEPT'))).toBe(false);
  });

  it('lists every deviation of the generated Content-Security-Policy from strict, with its reason', () => {
    const lines = renderReport(
      report({}, {
        csp: {
          level: 'loosened',
          deviations: [
            { directive: 'style-src', kind: 'sources-added', sources: ["'unsafe-inline'"], reason: 'Legacy chat widget.', origin: 'registry' },
            { directive: 'upgrade-insecure-requests', kind: 'directive-omitted', reason: 'The registry declares http: URLs.', origin: 'automatic' },
          ],
        },
      }),
    );
    const at = lines.indexOf('Content-Security-Policy (as generated from the registry): 2 deviations from strict');
    expect(lines.slice(at, at + 3)).toEqual([
      'Content-Security-Policy (as generated from the registry): 2 deviations from strict',
      "  style-src also allows 'unsafe-inline': Legacy chat widget.",
      '  upgrade-insecure-requests is left out (automatic): The registry declares http: URLs.',
    ]);
  });

  it('indents findings under their check and keeps a pasted registry entry aligned', () => {
    const undeclared: Finding = {
      severity: 'error',
      code: 'undeclared',
      message: 'cookie "_t" is not declared in the registry. Add to privacy.registry.yaml:\n- id: t\n  kind: cookie',
    };
    const warning: Finding = { severity: 'warning', code: 'unexercised', message: 'cookie "x" (artefact "x") is declared but was never observed.' };
    const lines = renderReport(
      report(
        { 'undeclared-drift': { status: 'fail', findings: [undeclared] }, unexercised: { status: 'warn', findings: [warning] }, 'banner-ux': { status: 'skipped' } },
        { strict: true, coverage: { exercised: ['a'], unexercised: ['x'], undeclared: [undeclared], wrongPurpose: [], attributeDrift: [] } },
      ),
    );
    expect(lines[1]).toBe('Pages: /, /about  (strict)');
    const at = lines.indexOf('FAIL  6. Undeclared drift');
    expect(lines.slice(at, at + 5)).toEqual([
      'FAIL  6. Undeclared drift',
      '      error    cookie "_t" is not declared in the registry. Add to privacy.registry.yaml:',
      '                 - id: t',
      '                   kind: cookie',
      'SKIP  7. Banner UX',
    ]);
    expect(lines).toContain('WARN  Coverage: unexercised declarations');
    expect(lines).toContain('      warning  cookie "x" (artefact "x") is declared but was never observed.');
    expect(lines).toContain('Coverage: 1 of 2 declared artefacts observed; 1 undeclared; 0 used without consent; 0 with attribute drift.');
    expect(lines).toContain('Unexercised: x');
    expect(lines[lines.length - 1]).toBe('Audit FAILED: 10 checks passed, 1 with warnings, 1 failed, 1 skipped (5.2s).');
  });
});
