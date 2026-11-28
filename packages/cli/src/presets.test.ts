/** Presets through the CLI: the registry-loading step expands them, `check` lists them, the lock stores the expansion. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './cli.ts';
import { parseRegistry } from './index.ts';
import type { CheckReport, LockFile } from './report.ts';

const HEAD = `version: 1
controller: { name: Example, contact: privacy@example.org, dpo: false, supervisoryAuthority: { name: Example Data Protection Authority } }
locales: [en]
defaultLocale: en
purposes:
  - id: essential
    version: 1
    basis: legitimate_interest
    title: { en: Essential }
    description: { en: Remembers your privacy choices. }
    dataCategories: [consent_choices]
    retention: 182d
    legitimateInterest: { en: Keeping a record of your privacy choices. }
    automatedDecisionMaking: false
    dataSubjects: [visitors]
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
artefacts:
  - { id: cc_cookie, kind: cookie, name: cc_cookie, duration: 182d, purposes: [essential] }
collectionPoints: []
receipts: { endpoint: /consent-receipts }
`;

const PLAUSIBLE = `presets:
  - use: plausible
    version: 1
    purpose: stats
    with: { script: pa-abc123.js }
`;

const PROXIED = `${PLAUSIBLE}    overrides:
      artefacts:
        plausible_script: { src: /js/script.js }
        plausible_event: { url: /api/event }
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'consent-kit-presets-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function cli(args: string[], registry?: string) {
  if (registry !== undefined) writeFileSync(join(dir, 'privacy.registry.yaml'), registry);
  let out = '';
  let err = '';
  const code = run(args, { cwd: dir, stdout: { write: (text) => (out += text) }, stderr: { write: (text) => (err += text) }, now: () => new Date('2026-03-04T05:06:07.000Z'), env: {} });
  return { code, out, err };
}

describe('check', () => {
  it('lists the adopted presets, flagging a draft, and passes', () => {
    const { code, out } = cli(['check'], HEAD + PLAUSIBLE);
    expect(code).toBe(0);
    expect(out).toBe(
      [
        'No privacy.lock.json: nothing has been released yet.',
        'The first release will be revision 1; every visitor is asked for the first time.',
        '',
        'Presets:',
        '  plausible@1.0.0 -> processor "plausible", artefacts plausible_script, plausible_event  [DRAFT: not yet verified against the live vendor]',
        '',
        'check passed',
        '',
      ].join('\n'),
    );
  });

  it('lists every local override of a preset default, as information and not as a failure', () => {
    const { code, out } = cli(['check'], HEAD + PROXIED);
    expect(code).toBe(0);
    expect(out).toContain(
      [
        'Local overrides of preset defaults (2):',
        '  artefact "plausible_script" src: "/js/script.js" here, "https://plausible.io/js/pa-abc123.js" in plausible@1.0.0; documented at https://plausible.io/docs/proxy/guides/nginx',
        '  artefact "plausible_event" url: "/api/event" here, "https://plausible.io/api/event" in plausible@1.0.0; documented at https://plausible.io/docs/events-api',
        '',
        'check passed',
      ].join('\n'),
    );
  });

  it('carries the presets and overrides in --json, and nothing for a registry without presets', () => {
    const report = JSON.parse(cli(['check', '--json'], HEAD + PROXIED).out) as CheckReport;
    expect(report.ok).toBe(true);
    expect(report.presets.applied.map((applied) => [applied.preset, applied.version, applied.status])).toEqual([['plausible', '1.0.0', 'draft']]);
    expect(report.presets.overrides.map((override) => [override.id, override.field, override.documented, override.local])).toEqual([
      ['plausible_script', 'src', 'https://plausible.io/js/pa-abc123.js', '/js/script.js'],
      ['plausible_event', 'url', 'https://plausible.io/api/event', '/api/event'],
    ]);
    const plain = JSON.parse(cli(['check', '--json'], HEAD).out) as CheckReport;
    expect(plain.presets).toEqual({ applied: [], overrides: [] });
    expect(cli(['check'], HEAD).out).not.toContain('Presets');
  });

  it('warns when the purpose has another basis than the preset expects', () => {
    const { code, out } = cli(['check'], `${HEAD}presets:\n  - { use: acme-analytics, version: 1, purpose: essential }\n`);
    expect(code).toBe(0);
    expect(out).toContain('warning  preset/basis-mismatch  Preset "acme-analytics@1.0.0": slot "analytics" is bound to purpose "essential", whose basis is "legitimate_interest"; the preset expects "consent"');
    expect(out).toContain('check passed, 1 warning');
  });

  it('reports a preset conflict as a validation error at the presets entry', () => {
    const { code, out } = cli(['check'], HEAD.replace('processors: []', 'processors:\n  - { id: plausible, name: Plausible, country: EE }') + PLAUSIBLE);
    expect(code).toBe(1);
    expect(out).toContain('privacy.registry.yaml:32:5  preset/id-collision  Preset "plausible@1.0.0" declares the processor "plausible", but /processors/0 already uses that id.');
    expect(out).toContain('check failed: 1 validation error');
  });
});

describe('release and diff', () => {
  it('stores the expanded registry in the lock, so a later change to a preset entry is an ordinary classified change', () => {
    expect(cli(['release'], HEAD + PLAUSIBLE).code).toBe(0);
    const lock = JSON.parse(readFileSync(join(dir, 'privacy.lock.json'), 'utf8')) as LockFile;
    expect(lock.registry).not.toHaveProperty('presets');
    expect(lock.registry.processors.map((processor) => processor.id)).toEqual(['plausible']);
    expect(lock.registry.artefacts.map((artefact) => artefact.id)).toEqual(['cc_cookie', 'plausible_event', 'plausible_script']);

    // Unchanged source: nothing to release.
    expect(cli(['check']).out).toContain('No changes since revision 1');

    // Moving to the proxied setup changes two expanded artefacts.
    const report = JSON.parse(cli(['diff', '--json'], HEAD + PROXIED).out) as CheckReport;
    expect(report.changes.map((change) => change.path).sort()).toEqual(['artefacts.plausible_event.url', 'artefacts.plausible_script.src']);
  });

  it('treats replacing hand-written entries by the preset that declares the same thing as no change', () => {
    const byHand = HEAD.replace('processors: []', 'processors:\n  - { id: acme-analytics, name: Acme Analytics, role: processor, legalEntity: Acme Analytics GmbH, country: DE }').replace(
      'collectionPoints: []',
      `  - { id: acme_script, kind: script, src: "http://127.0.0.1:4174/analytics.js", processor: acme-analytics, purposes: [stats] }
  - { id: acme_id, kind: cookie, name: _acme_id, duration: 90d, sameSite: Lax, processor: acme-analytics, purposes: [stats], description: { en: Random visitor id used to count returning visitors. } }
  - { id: acme_last_page, kind: storage, area: local, key: acme_last_page, processor: acme-analytics, purposes: [stats], description: { en: "The last page you viewed, to measure navigation paths." } }
  - { id: acme_collect, kind: endpoint, url: "http://127.0.0.1:4174/collect", processor: acme-analytics, purposes: [stats] }
collectionPoints: []`,
    );
    expect(cli(['release'], byHand).code).toBe(0);
    const { code, out } = cli(['check'], `${HEAD}presets:\n  - { use: acme-analytics, version: 1, purpose: stats }\n`);
    expect(code).toBe(0);
    expect(out).toContain('No changes since revision 1');
  });
});

describe('build and script-tag', () => {
  it('compile the expanded entries like hand-written ones', () => {
    expect(cli(['build'], HEAD + PLAUSIBLE).code).toBe(0);
    expect(readFileSync(join(dir, 'src/consent.gen/csp.json'), 'utf8')).toContain('https://plausible.io');
    expect(cli(['script-tag', 'plausible_script']).out).toContain('https://plausible.io/js/pa-abc123.js');
  });
});

describe('the importable parseRegistry', () => {
  it('resolves presets, so a site build script sees the same registry as the CLI', () => {
    const parsed = parseRegistry(HEAD + PLAUSIBLE);
    expect(parsed.ok && parsed.registry.artefacts.map((artefact) => artefact.id)).toEqual(['cc_cookie', 'plausible_script', 'plausible_event']);
  });
});
