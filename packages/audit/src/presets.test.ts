/** The audit's preset hook: overrides of preset defaults travel from the registry into the report. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from './cli.ts';
import { renderReport } from './render.ts';
import type { AuditOptions, AuditReport } from './types.ts';

const REGISTRY = `version: 1
controller: { name: Example, contact: privacy@example.org, dpo: false, supervisoryAuthority: { name: Example Data Protection Authority } }
locales: [en]
defaultLocale: en
purposes:
  - id: stats
    version: 1
    basis: consent
    title: { en: Statistics }
    description: { en: Counts page views to see which pages are read. }
    dataCategories: [usage_events]
    retention: 90d
    automatedDecisionMaking: false
    dataSubjects: [visitors]
processors: []
artefacts: []
collectionPoints: []
receipts: { endpoint: /consent-receipts }
presets:
  - use: acme-analytics
    version: 1
    purpose: stats
    exclude: [acme_last_page]
    overrides:
      artefacts:
        acme_id: { duration: 30d }
`;

function report(options: AuditOptions): AuditReport {
  return {
    ok: true,
    url: options.url,
    pages: ['/'],
    strict: false,
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 1000,
    checks: [],
    coverage: { exercised: [], unexercised: [], undeclared: [], wrongPurpose: [], attributeDrift: [] },
    summary: { passed: 0, warned: 0, failed: 0, skipped: 0 },
    csp: { level: 'strict', deviations: [] },
    receipts: options.registry?.receipts ?? null,
    ...(options.presets ? { presets: { applied: options.presets.applied, overrides: options.presets.overrides } } : {}),
  };
}

describe('the audit CLI with a registry that adopts presets', () => {
  it('expands the presets, audits the plain registry and reports the local overrides', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'consent-kit-audit-presets-'));
    try {
      writeFileSync(join(dir, 'privacy.registry.yaml'), REGISTRY);
      let received: AuditOptions | undefined;
      let out = '';
      const code = await run(['https://site.example', '--registry', 'privacy.registry.yaml'], {
        cwd: dir,
        stdout: { write: (text) => (out += text) },
        stderr: { write: () => undefined },
        audit: async (options) => {
          received = options;
          return report(options);
        },
      });
      expect(code).toBe(0);
      expect(received?.registry.artefacts.map((artefact) => artefact.id)).toEqual(['acme_script', 'acme_id', 'acme_collect']);
      expect(received?.presets?.overrides).toHaveLength(2);
      expect(out).toContain(
        [
          'Presets:',
          '  acme-analytics@1.0.0 -> processor "acme-analytics", artefacts acme_script, acme_id, acme_collect  [synthetic]',
          'Local overrides of preset defaults (2):',
          '  artefact "acme_id" duration: "30d" here, "90d" in acme-analytics@1.0.0; documented at examples/static-site/vendor/analytics.js',
          '  artefact "acme_last_page" of acme-analytics@1.0.0 is documented by the preset but excluded here; documented at examples/static-site/vendor/analytics.js',
        ].join('\n'),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('renderReport', () => {
  it('prints nothing about presets for a report without them', () => {
    expect(renderReport(report({ url: 'https://site.example/', registry: undefined as never })).join('\n')).not.toContain('Presets');
  });
});
