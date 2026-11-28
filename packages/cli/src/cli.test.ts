import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run, type RunOptions } from './cli.ts';
import type { CheckReport, LockFile } from './report.ts';

const FIXTURE = readFileSync(
  fileURLToPath(new URL('../../schema/fixtures/vacation-planner.registry.yaml', import.meta.url)),
  'utf8',
);
const NOW = new Date('2026-03-04T05:06:07.000Z');
const ESC = '\u001b';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'consent-kit-cli-'));
  writeRegistry(FIXTURE);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function cli(args: string[], options: { isTTY?: boolean; env?: Record<string, string>; now?: Date } = {}) {
  let out = '';
  let err = '';
  const code = run(args, {
    cwd: dir,
    stdout: { write: (text) => (out += text), isTTY: options.isTTY },
    stderr: { write: (text) => (err += text) },
    now: () => options.now ?? NOW,
    env: options.env ?? {},
  });
  return { code, out, err };
}

function writeRegistry(yaml: string): void {
  writeFileSync(join(dir, 'privacy.registry.yaml'), yaml);
}

/** The fixture with each `[from, to]` applied once; fails loudly if `from` is not in it. */
function fixtureWith(...edits: [string, string][]): string {
  let yaml = FIXTURE;
  for (const [from, to] of edits) {
    if (!yaml.includes(from)) throw new Error(`fixture does not contain ${JSON.stringify(from)}`);
    yaml = yaml.replace(from, to);
  }
  return yaml;
}

function writeReview(review: unknown): void {
  writeFileSync(join(dir, 'privacy.review.json'), JSON.stringify(review));
}

const readJson = <T>(name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as T;
const readLock = () => readJson<LockFile>('privacy.lock.json');
const jsonReport = (command = 'check') => JSON.parse(cli([command, '--json']).out) as CheckReport;

// Edits to the fixture. The analytics purpose is a consent purpose; plausible serves only it.
const LONGER_RETENTION: [string, string] = ['retention: 365d', 'retention: 730d'];
const ANALYTICS_V2: [string, string] = [
  'id: analytics\n    version: 1',
  'id: analytics\n    version: 2',
];
const NEW_DPA_URL: [string, string] = ['https://plausible.io/dpa', 'https://plausible.io/dpa-v2'];
const ESSENTIAL_SHORTER: [string, string] = ['retention: 182d', 'retention: 90d'];
const UNKNOWN_PURPOSE: [string, string] = ['purposes: [analytics]', 'purposes: [nope]'];

describe('check', () => {
  it('says nobody is asked when no purpose needs consent', () => {
    writeRegistry(
      [
        'version: 1',
        'controller: { name: Docs Site, contact: privacy@docs.example, address: Example Street 1, dpo: false, supervisoryAuthority: { name: Example Authority, url: "https://dpa.example" } }',
        'locales: [en]',
        'defaultLocale: en',
        'purposes:',
        '  - { id: essential, version: 1, basis: legitimate_interest, title: { en: Essential }, description: { en: Remembers your colour theme. }, dataCategories: [display_preferences], retention: 30d, legitimateInterest: { en: Showing the site in the theme you picked. }, automatedDecisionMaking: false, dataSubjects: [visitors], processors: [] }',
        'processors: []',
        'artefacts:',
        '  - { id: theme, kind: storage, area: local, key: theme, purposes: [essential], description: { en: Remembers the theme. } }',
        'collectionPoints: []',
        'dataCategories: { display_preferences: { title: { en: Display preferences } } }',
        'dataSubjectCategories: { visitors: { title: { en: Visitors } } }',
        'securityMeasures: { en: Static site. }',
        '',
      ].join('\n'),
    );
    const { code, out } = cli(['check']);
    expect(code).toBe(0);
    expect(out).toContain('The first release will be revision 1. No purpose asks for consent, so no visitor is asked anything.');
    expect(out).not.toContain('every visitor is asked');
    expect(jsonReport().consentPurposes).toEqual([]);
  });

  it('passes a valid registry with no lock file and announces the first release', () => {
    const { code, out, err } = cli(['check']);
    expect(code).toBe(0);
    expect(out).toContain('nothing has been released yet');
    expect(out).toContain('revision 1');
    expect(out).toContain('check passed');
    expect(err).toBe('');
  });

  it('prints validation errors as file:line:col  rule  message and exits 1', () => {
    writeRegistry(fixtureWith(UNKNOWN_PURPOSE));
    const { code, out } = cli(['check']);
    expect(code).toBe(1);
    expect(out).toMatch(/^privacy\.registry\.yaml:\d+:\d+ {2}artefact\/unknown-purpose {2}\S/m);
    expect(out).toContain('check failed: 1 validation error');
  });

  it('reads the registry, lock and review file from --registry', () => {
    mkdirSync(join(dir, 'config'));
    writeFileSync(join(dir, 'config', 'site.yaml'), fixtureWith(UNKNOWN_PURPOSE));
    const { code, out } = cli(['check', '--registry', 'config/site.yaml']);
    expect(code).toBe(1);
    expect(out).toMatch(/^config\/site\.yaml:\d+:\d+ {2}artefact\/unknown-purpose/m);
  });

  describe('against a released registry', () => {
    beforeEach(() => {
      expect(cli(['release']).code).toBe(0);
    });

    it('passes when nothing changed', () => {
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toContain('No changes since revision 1 (released 2026-03-04T05:06:07.000Z).');
    });

    it('fails a material change without a version bump', () => {
      writeRegistry(fixtureWith(LONGER_RETENTION));
      const { code, out } = cli(['check']);
      expect(code).toBe(1);
      expect(out).toMatch(/^error {2}version\/missing_bump {2}Purpose "analytics"/m);
      expect(out).toContain('check failed: 1 error');
    });

    it('fails a version that skips a number', () => {
      writeRegistry(fixtureWith(LONGER_RETENTION, ['id: analytics\n    version: 1', 'id: analytics\n    version: 3']));
      const { code, out } = cli(['check']);
      expect(code).toBe(1);
      expect(out).toContain('version/version_skipped');
    });

    it('passes a bumped material change and says who is affected and what follows', () => {
      writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toContain('Material (purpose version bump required): 1');
      expect(out).toContain('purpose.retention_longer@purposes.analytics.retention');
      expect(out).toContain('"365d" -> "730d"');
      expect(out).toContain('analytics (consent): re-consent');
      expect(out).toContain('Visitors will be asked to consent again: revision 1 -> 2.');
    });

    it('reports a notice update, not re-consent, for a non-consent purpose', () => {
      writeRegistry(
        fixtureWith(['retention: 182d', 'retention: 365d'], ['id: essential\n    version: 1', 'id: essential\n    version: 2']),
      );
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toContain('essential (legitimate_interest): notice update');
      expect(out).toContain('Visitors will not be asked again: revision stays at 1.');
    });

    it('groups not-material changes as changelog only', () => {
      writeRegistry(fixtureWith(ESSENTIAL_SHORTER));
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toContain('Not material: 1');
      expect(out).toContain('essential (legitimate_interest): changelog only');
    });

    it('fails a needs_confirmation change until its key is acknowledged', () => {
      writeRegistry(fixtureWith(NEW_DPA_URL));
      const before = cli(['check']);
      expect(before.code).toBe(1);
      expect(before.out).toContain('Needs confirmation (presumed not material): 1');
      expect(before.out).toContain('[not acknowledged]');
      expect(before.out).toMatch(/^error {2}confirmation\/unacknowledged/m);

      const key = jsonReport().changes[0]!.key;
      writeReview({ acknowledged: [key] });
      const after = cli(['check']);
      expect(after.code).toBe(0);
      expect(after.out).toContain('[acknowledged]');
    });

    it('fails a needs_review change until its key is acknowledged', () => {
      writeRegistry(fixtureWith(NEW_DPA_URL, ANALYTICS_V2));
      const key = jsonReport().changes[0]!.key;
      writeReview({ overrides: { [key]: 'needs_review' } });

      const before = cli(['check']);
      expect(before.code).toBe(1);
      expect(before.out).toContain('Needs review (blocks the build until a person acknowledges it): 1');
      expect(before.out).toContain('escalated from needs_confirmation');
      expect(before.out).toContain('analytics (consent): human review');
      expect(before.out).toMatch(/^error {2}review\/unacknowledged/m);

      writeReview({ overrides: { [key]: 'needs_review' }, acknowledged: [key] });
      expect(cli(['check']).code).toBe(0);
    });

    it('still demands the version bump for an acknowledged needs_review change', () => {
      writeRegistry(fixtureWith(NEW_DPA_URL));
      const key = jsonReport().changes[0]!.key;
      writeReview({ overrides: { [key]: 'needs_review' }, acknowledged: [key] });
      const { code, out } = cli(['check']);
      expect(code).toBe(1);
      expect(out).toContain('version/missing_bump');
    });

    it('warns about an unnecessary bump but exits 0', () => {
      writeRegistry(fixtureWith(ANALYTICS_V2));
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toMatch(/^warning {2}version\/unnecessary_bump/m);
      expect(out).toContain('check passed, 1 warning');
    });

    it('warns about rejected overrides and unknown acknowledgements but exits 0', () => {
      writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
      writeReview({
        overrides: { 'purpose.retention_longer@purposes.analytics.retention': 'not_material', 'nope@nowhere': 'material' },
        acknowledged: ['gone@nowhere'],
      });
      const { code, out } = cli(['check']);
      expect(code).toBe(0);
      expect(out).toMatch(/^warning {2}override\/downgrade/m);
      expect(out).toMatch(/^warning {2}override\/unknown_change/m);
      expect(out).toMatch(/^warning {2}acknowledgement\/unknown_change/m);
      // The downgrade was not honoured.
      expect(out).toContain('analytics (consent): re-consent');
    });

    it('warns when the lock file was edited by hand', () => {
      const lock = readLock();
      lock.registry.controller.name = 'Someone Else';
      writeFileSync(join(dir, 'privacy.lock.json'), JSON.stringify(lock));
      const { out } = cli(['check']);
      expect(out).toMatch(/^warning {2}lock\/hash_mismatch/m);
    });
  });

  describe('--json', () => {
    it('emits the stable report shape for a first release', () => {
      const report = jsonReport();
      expect(Object.keys(report)).toEqual([
        'reportVersion',
        'ok',
        'registry',
        'lock',
        'firstRelease',
        'policyHash',
        'unreleasedChanges',
        'revision',
        'reconsentRequired',
        'validationErrors',
        'changes',
        'purposesNeedingBump',
        'missingVersionBumps',
        'unnecessaryBumps',
        'versionIssues',
        'rejectedOverrides',
        'errors',
        'warnings',
        'presets',
        'csp',
        'receipts',
        'consentPurposes',
      ]);
      expect(report).toMatchObject({
        reportVersion: 1,
        ok: true,
        registry: 'privacy.registry.yaml',
        lock: { path: 'privacy.lock.json', exists: false, revision: null, policyHash: null, releasedAt: null },
        firstRelease: true,
        unreleasedChanges: true,
        revision: { released: null, pending: 1 },
        reconsentRequired: true,
        changes: [],
        errors: [],
        warnings: [],
      });
      expect(report.policyHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('carries validation errors with their positions', () => {
      writeRegistry(fixtureWith(UNKNOWN_PURPOSE));
      const { code, out } = cli(['check', '--json']);
      const report = JSON.parse(out) as CheckReport;
      expect(code).toBe(1);
      expect(report.ok).toBe(false);
      expect(report.policyHash).toBeNull();
      expect(report.revision.pending).toBeNull();
      expect(report.validationErrors[0]).toMatchObject({ rule: 'artefact/unknown-purpose', line: expect.any(Number) });
    });

    it('carries the classified changes, their acknowledgement state and the findings', () => {
      cli(['release']);
      writeRegistry(fixtureWith(LONGER_RETENTION, NEW_DPA_URL));
      const { code, out } = cli(['check', '--json']);
      const report = JSON.parse(out) as CheckReport;
      expect(code).toBe(1);
      expect(report).toMatchObject({
        ok: false,
        firstRelease: false,
        unreleasedChanges: true,
        revision: { released: 1, pending: 2 },
        reconsentRequired: true,
        purposesNeedingBump: ['analytics'],
        missingVersionBumps: ['analytics'],
      });
      expect(report.lock).toMatchObject({ exists: true, revision: 1, releasedAt: NOW.toISOString() });
      const byKind = Object.fromEntries(report.changes.map((change) => [change.kind, change]));
      expect(byKind['purpose.retention_longer']).toMatchObject({
        key: 'purpose.retention_longer@purposes.analytics.retention',
        classification: 'material',
        acknowledgement: 'not_required',
        before: '365d',
        after: '730d',
        affectedPurposes: [{ id: 'analytics', consent: true, consequence: 'reconsent' }],
      });
      expect(byKind['processor.metadata_changed']).toMatchObject({
        classification: 'needs_confirmation',
        acknowledgement: 'missing',
      });
      expect(report.errors.map((finding) => finding.code).sort()).toEqual([
        'confirmation/unacknowledged',
        'version/missing_bump',
      ]);
    });
  });
});

describe('diff', () => {
  it('prints the same diff as check and exits 0 even when check would fail', () => {
    cli(['release']);
    writeRegistry(fixtureWith(LONGER_RETENTION));
    expect(cli(['check']).code).toBe(1);
    const { code, out } = cli(['diff']);
    expect(code).toBe(0);
    expect(out).toContain('purpose.retention_longer@purposes.analytics.retention');
    expect(out).not.toContain('check failed');
  });

  it('supports --json', () => {
    const { code, out } = cli(['diff', '--json']);
    expect(code).toBe(0);
    expect((JSON.parse(out) as CheckReport).firstRelease).toBe(true);
  });

  it('exits 1 when the registry is invalid, because there is no diff to print', () => {
    writeRegistry(fixtureWith(UNKNOWN_PURPOSE));
    const { code, out } = cli(['diff']);
    expect(code).toBe(1);
    expect(out).toContain('artefact/unknown-purpose');
  });
});

describe('consent receipts', () => {
  const ENDPOINT = 'receipts:\n  endpoint: /api/consent-receipts\n';
  const OPT_OUT: [string, string] = [ENDPOINT, 'receipts:\n  optOut:\n    reason: The parent site records every decision, ticket PRIV-12.\n'];

  it('carries the endpoint in --json, and says nothing about it otherwise: that is the normal case', () => {
    const { code, out } = cli(['check']);
    expect(code).toBe(0);
    expect(out).not.toContain('receipts');
    expect(jsonReport().receipts).toEqual({ endpoint: '/api/consent-receipts' });
    expect(jsonReport().warnings).toEqual([]);
  });

  it('warns loudly about an opt-out, with its reason, on check and on build', () => {
    writeRegistry(fixtureWith(OPT_OUT));
    const check = cli(['check']);
    expect(check.code).toBe(0);
    expect(check.out).toMatch(/^warning {2}receipts\/opted-out {2}No consent receipts are kept/m);
    expect(check.out).toContain('Reason given: The parent site records every decision, ticket PRIV-12.');
    expect(check.out).toContain('check passed, 1 warning');
    const report = jsonReport();
    expect(report.receipts).toEqual({ optOut: { reason: 'The parent site records every decision, ticket PRIV-12.' } });
    expect(report.warnings.map((warning) => warning.code)).toEqual(['receipts/opted-out']);
    expect(cli(['build']).out).toMatch(/^warning {2}receipts\/opted-out/m);
  });

  describe('the receipt manifest', () => {
    const MANIFEST = 'src/consent.gen/receipts.manifest.gen.json';
    type Manifest = { manifestVersion: number; endpoint: string; policies: { policyHash: string; revision: number; consentPurposes: Record<string, number>; otherPurposes: string[]; supersededAt: string | null }[] };

    it('is written next to the other outputs with the policy the generated module sends', () => {
      expect(cli(['build']).code).toBe(0);
      const manifest = readJson<Manifest>(MANIFEST);
      const report = jsonReport();
      expect(manifest).toEqual({
        manifestVersion: 1,
        endpoint: '/api/consent-receipts',
        policies: [{ policyHash: report.policyHash, revision: 1, consentPurposes: { analytics: 1, contributor_credit: 1 }, otherPurposes: expect.any(Array), supersededAt: null }],
      });
      expect(manifest.policies[0]?.otherPurposes.length).toBeGreaterThan(0);
      expect(readFileSync(join(dir, 'src/consent.gen/cookieconsent.config.gen.ts'), 'utf8')).toContain(`policyHash: "${report.policyHash}"`);
    });

    it('lists the build’s policy and every released one, each with its own versions', () => {
      cli(['release']);
      const first = readLock();
      writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
      cli(['release'], { now: new Date('2026-06-01T00:00:00.000Z') });
      const second = readLock();
      expect(second.history.map((entry) => [entry.revision, entry.policyHash, entry.releasedAt])).toEqual([
        [1, first.policyHash, '2026-03-04T05:06:07.000Z'],
        [2, second.policyHash, '2026-06-01T00:00:00.000Z'],
      ]);
      // An unreleased change on top: the build's policy, then both releases, newest first.
      writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2, ESSENTIAL_SHORTER));
      expect(cli(['build']).code).toBe(0);
      const manifest = readJson<Manifest>(MANIFEST);
      expect(manifest.policies.map((policy) => [policy.policyHash, policy.revision, policy.consentPurposes, policy.supersededAt])).toEqual([
        [jsonReport().policyHash, 2, { analytics: 2, contributor_credit: 1 }, null],
        [second.policyHash, 2, { analytics: 2, contributor_credit: 1 }, null],
        [first.policyHash, 1, { analytics: 1, contributor_credit: 1 }, '2026-06-01T00:00:00.000Z'],
      ]);
    });

    it('reads a lock written before the history existed, and writes the history on the next release', () => {
      cli(['release']);
      const { history, ...current } = readLock();
      writeFileSync(join(dir, 'privacy.lock.json'), `${JSON.stringify({ ...current, lockVersion: 1 }, null, 2)}\n`);
      expect(cli(['check']).code).toBe(0);
      expect(cli(['build']).code).toBe(0);
      expect(readJson<Manifest>(MANIFEST).policies.map((policy) => policy.policyHash)).toEqual([current.policyHash]);

      writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
      expect(cli(['release'], { now: new Date('2026-06-01T00:00:00.000Z') }).code).toBe(0);
      const lock = readLock();
      expect(lock.lockVersion).toBe(2);
      expect(lock.history).toEqual([history[0], expect.objectContaining({ revision: 2, policyHash: lock.policyHash })]);
    });

    it('refuses a lock whose history does not end with its release', () => {
      cli(['release']);
      const lock = readLock();
      writeFileSync(join(dir, 'privacy.lock.json'), JSON.stringify({ ...lock, history: [{ ...lock.history[0], revision: 7 }] }));
      expect(cli(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('history') });
      writeFileSync(join(dir, 'privacy.lock.json'), JSON.stringify({ ...lock, history: [{ revision: 1 }] }));
      expect(cli(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('history[0]') });
    });

    it('is not written when the registry opts out', () => {
      writeRegistry(fixtureWith(OPT_OUT));
      expect(cli(['build']).code).toBe(0);
      expect(existsSync(join(dir, MANIFEST))).toBe(false);
    });
  });

  it('refuses to build a registry that asks for consent without saying where receipts go', () => {
    writeRegistry(fixtureWith([ENDPOINT, '']));
    const { code, out, err } = cli(['build']);
    expect(code).toBe(1);
    expect(out).toContain('receipts/not-stated');
    expect(err).toContain('build refused');
  });

  it('needs a confirmation to switch from an endpoint to the opt-out', () => {
    cli(['release']);
    writeRegistry(fixtureWith(OPT_OUT));
    const report = jsonReport();
    expect(report.ok).toBe(false);
    expect(report.changes.map((change) => [change.key, change.classification, change.acknowledgement])).toEqual([
      ['receipts.opted_out@receipts.optOut', 'needs_confirmation', 'missing'],
    ]);
    writeReview({ acknowledged: ['receipts.opted_out@receipts.optOut'] });
    expect(jsonReport().ok).toBe(true);
    expect(jsonReport().reconsentRequired).toBe(false);
  });
});

describe('build', () => {
  const OUT = 'src/consent.gen';
  const FILES = [
    '_headers',
    'cookieconsent.config.gen.ts',
    'csp.json',
    'guard-manifest.json',
    'guard.inline.js',
    'policy.json',
    'receipts.manifest.gen.json',
    'registry.gen.ts',
    'storage.gen.ts',
  ];
  const generated = (name: string, out = OUT) => readFileSync(join(dir, out, name), 'utf8');

  describe('with subjectRequests', () => {
    const SECTION = [
      'subjectRequests:',
      '  endpoint: /privacy/requests',
      '  notify: privacy@vacation-planner.example',
      '  types: [access, erasure]',
      '  retention: 3y',
      '',
    ].join('\n');
    const REQUEST_FILES = [
      'subject-request-form.de.html',
      'subject-request-form.en.html',
      'subject-request-page.de.html',
      'subject-request-page.en.html',
      'subject-requests.manifest.gen.json',
    ];

    it('writes nothing for requests without the section, and leaves the other outputs as they were', () => {
      cli(['build']);
      const before = Object.fromEntries(FILES.map((name) => [name, generated(name)]));
      writeRegistry(`${FIXTURE}\n${SECTION}`);
      expect(cli(['build']).code).toBe(0);
      expect(readdirSync(join(dir, OUT)).sort()).toEqual([...FILES, ...REQUEST_FILES].sort());
      // The policy hash covers the section, so the files that carry it change; nothing else does.
      for (const name of FILES) {
        if (['cookieconsent.config.gen.ts', 'policy.json', 'receipts.manifest.gen.json', 'registry.gen.ts'].includes(name)) continue;
        expect(generated(name), name).toBe(before[name]);
      }
    });

    it('writes the form per locale and the manifest the handler reads, with the policy of the build', () => {
      writeRegistry(`${FIXTURE}\n${SECTION}`);
      expect(cli(['build']).code).toBe(0);
      expect(generated('subject-request-form.de.html')).toContain('<form class="ck-subject-request" method="post" action="/privacy/requests"');
      const manifest = JSON.parse(generated('subject-requests.manifest.gen.json')) as { endpoint: string; policyHash: string; types: string[]; locales: Record<string, unknown> };
      expect(manifest).toMatchObject({ endpoint: '/privacy/requests', types: ['access', 'erasure'], policyHash: jsonReport().policyHash });
      expect(Object.keys(manifest.locales)).toEqual(['en', 'de']);
    });

    it('uses the project\'s phrase overrides from privacy.documents.json', () => {
      writeRegistry(`${FIXTURE}\n${SECTION}`);
      writeFileSync(join(dir, 'privacy.documents.json'), JSON.stringify({ phrases: { 'subject_request.form.submit': { en: 'Submit my request' } } }));
      expect(cli(['build']).code).toBe(0);
      expect(generated('subject-request-form.en.html')).toContain('<button type="submit">Submit my request</button>');
    });

    it('refuses an endpoint on another origin', () => {
      writeRegistry(`${FIXTURE}\n${SECTION.replace('/privacy/requests', 'https://forms.example.org/requests')}`);
      const { code, out } = cli(['build']);
      expect(code).toBe(1);
      expect(out).toContain('subject-requests/endpoint-not-same-origin');
    });
  });

  it('writes the compiler files, the inline guard and a _headers fragment to src/consent.gen', () => {
    const { code, out } = cli(['build']);
    expect(code).toBe(0);
    expect(readdirSync(join(dir, OUT)).sort()).toEqual(FILES);
    expect(out).toContain(`created  ${join(OUT, 'policy.json')}`);
    expect(out).toContain('Built revision 1 with guard mode "enforce": 9 written, 0 unchanged.');

    const csp = JSON.parse(generated('csp.json')) as { header: string };
    expect(generated('_headers')).toBe(`/*\n  Content-Security-Policy: ${csp.header}\n`);
    const guardHash = createHash('sha256').update(generated('guard.inline.js'), 'utf8').digest('base64');
    expect(csp.header).toContain(`'sha256-${guardHash}'`);
    expect(generated('guard.inline.js')).toContain('"mode":"enforce"');
    expect(() => new Function(generated('guard.inline.js'))).not.toThrow();
  });

  it('emits the strict Content-Security-Policy by default', () => {
    cli(['build']);
    const csp = JSON.parse(generated('csp.json')) as { level: string; deviations: unknown[]; header: string; headerName: string };
    expect(csp).toMatchObject({ level: 'strict', deviations: [], headerName: 'Content-Security-Policy' });
    expect(csp.header).toMatch(/^default-src 'none'; script-src 'self' 'sha256-[A-Za-z0-9+/]{43}=' https:\/\/challenges\.cloudflare\.com https:\/\/plausible\.io; style-src 'self'; font-src 'self'; img-src 'self'; /);
    expect(csp.header).toMatch(/; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests$/);
    expect(csp.header).not.toMatch(/unsafe-|\*|data:|blob:/);
    expect(cli(['check']).out).not.toContain('Content-Security-Policy');
    expect((JSON.parse(cli(['check', '--json']).out) as CheckReport).csp).toEqual({ level: 'strict', deviations: [] });
  });

  it('writes the loosened, report-only policy the registry asks for, and check lists every deviation', () => {
    writeRegistry(
      `${FIXTURE}
csp:
  reportOnly: true
  reportUri: /csp-reports
  reportTo: csp
  allow:
    - directive: style-src
      sources: ["'unsafe-inline'"]
      reason: The legacy chat widget injects inline styles (WEB-123).
`,
    );
    expect(cli(['build']).code).toBe(0);
    const csp = JSON.parse(generated('csp.json')) as { level: string; header: string };
    expect(csp.level).toBe('loosened');
    expect(csp.header).toContain("style-src 'self' 'unsafe-inline';");
    expect(generated('_headers')).toBe(`/*\n  Content-Security-Policy-Report-Only: ${csp.header}\n  Reporting-Endpoints: csp="/csp-reports"\n`);

    const { code, out } = cli(['check']);
    expect(code).toBe(0);
    expect(out).toContain(
      [
        'Content-Security-Policy: 2 deviations from strict',
        "  style-src also allows 'unsafe-inline': The legacy chat widget injects inline styles (WEB-123).",
        '  the policy is report-only and blocks nothing: csp.reportOnly is true in the registry: violations are reported, nothing is blocked.',
      ].join('\n'),
    );
    const report = JSON.parse(cli(['check', '--json']).out) as CheckReport;
    expect(report.csp?.deviations.map((deviation) => [deviation.directive, deviation.kind, deviation.origin])).toEqual([
      ['style-src', 'sources-added', 'registry'],
      ['policy', 'report-only', 'registry'],
    ]);
  });

  it('a loosening added after a release waits for a confirmation, and removing it does not', () => {
    cli(['release']);
    const loosened = `${FIXTURE}\ncsp:\n  allow:\n    - { directive: img-src, sources: ["data:"], reason: Inline SVG icons in the editor. }\n`;
    writeRegistry(loosened);
    const pending = cli(['check']);
    expect(pending.code).toBe(1);
    expect(pending.out).toContain('Needs confirmation (presumed not material): 1');
    expect(pending.out).toContain('csp.loosened@csp.allow.img-src.data:  [not acknowledged]');
    expect(pending.out).toContain('Visitors will not be asked again');
    writeFileSync(join(dir, 'privacy.review.json'), JSON.stringify({ acknowledged: ['csp.loosened@csp.allow.img-src.data:'] }));
    expect(cli(['check']).code).toBe(0);
    expect(cli(['release']).code).toBe(0);
    writeRegistry(FIXTURE);
    const tightened = cli(['check']);
    expect(tightened.code).toBe(0);
    expect(tightened.out).toContain('csp.tightened@csp.allow.img-src.data:');
  });

  it('honours --out, --guard-mode and --report-url', () => {
    const { code } = cli(['build', '--out', 'gen', '--guard-mode', 'report', '--report-url', 'https://example.test/r']);
    expect(code).toBe(0);
    const guard = generated('guard.inline.js', 'gen');
    expect(guard).toContain('"mode":"report"');
    expect(guard).toContain('"reportUrl":"https://example.test/r"');
    expect(existsSync(join(dir, OUT))).toBe(false);
  });

  it('is deterministic and leaves unchanged files untouched', () => {
    cli(['build']);
    const before = FILES.map((name) => generated(name));
    rmSync(join(dir, OUT), { recursive: true });
    cli(['build']);
    expect(FILES.map((name) => generated(name))).toEqual(before);

    // Backdate the files so that any rewrite would show in the mtime.
    const past = new Date('2001-01-01T00:00:00Z');
    for (const name of FILES) utimesSync(join(dir, OUT, name), past, past);
    const { out } = cli(['build']);
    expect(out).toContain('0 written, 9 unchanged');
    for (const name of FILES) expect(statSync(join(dir, OUT, name)).mtimeMs).toBe(past.getTime());
  });

  it('rewrites only the files whose contents changed', () => {
    cli(['build']);
    writeFileSync(join(dir, OUT, 'csp.json'), '{}\n');
    const { out } = cli(['build']);
    expect(out).toContain(`updated    ${join(OUT, 'csp.json')}`);
    expect(out).toContain(`unchanged  ${join(OUT, 'policy.json')}`);
    expect(out).toContain('1 written, 8 unchanged');
  });

  it('refuses to build when the check fails and writes nothing', () => {
    writeRegistry(fixtureWith(UNKNOWN_PURPOSE));
    const { code, out, err } = cli(['build']);
    expect(code).toBe(1);
    expect(out).toContain('artefact/unknown-purpose');
    expect(err).toContain('build refused');
    expect(existsSync(join(dir, OUT))).toBe(false);
  });

  it('refuses to build on an unacknowledged change', () => {
    cli(['release']);
    writeRegistry(fixtureWith(NEW_DPA_URL));
    expect(cli(['build']).code).toBe(1);
    expect(existsSync(join(dir, OUT))).toBe(false);
  });

  it('compiles with the pending revision, so a build before the release already re-asks', () => {
    cli(['release']);
    cli(['build']);
    const config = () => generated('cookieconsent.config.gen.ts');
    expect(config()).toMatch(/\brevision"?: 1\b/);

    writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
    const { code, out } = cli(['build']);
    expect(code).toBe(0);
    expect(out).toContain('Built revision 2');
    expect(out).toContain('revision 1 -> 2');
    expect(config()).toMatch(/\brevision"?: 2\b/);
  });

  describe('--check', () => {
    it('exits 1 and writes nothing when files are missing', () => {
      const { code, out, err } = cli(['build', '--check']);
      expect(code).toBe(1);
      expect(out).toContain(`missing  ${join(OUT, 'policy.json')}`);
      expect(err).toContain('9 generated files out of date');
      expect(existsSync(join(dir, OUT))).toBe(false);
    });

    it('exits 0 when everything is up to date', () => {
      cli(['build']);
      const { code, out } = cli(['build', '--check']);
      expect(code).toBe(0);
      expect(out).toContain('9 generated files in src/consent.gen are up to date');
    });

    it('exits 1 and names the stale files after the registry changed, without touching them', () => {
      cli(['build']);
      const before = generated('policy.json');
      writeRegistry(fixtureWith(ESSENTIAL_SHORTER));
      const { code, out } = cli(['build', '--check']);
      expect(code).toBe(1);
      expect(out).toContain(`stale  ${join(OUT, 'policy.json')}`);
      expect(out).not.toContain('_headers');
      expect(generated('policy.json')).toBe(before);
    });

    it('is stale when built with a different guard mode', () => {
      cli(['build']);
      const { code, out } = cli(['build', '--check', '--guard-mode', 'record']);
      expect(code).toBe(1);
      // The guard's hash is part of the CSP, so the two CSP files go stale with it.
      expect(out.trim().split('\n')).toEqual(
        ['_headers', 'csp.json', 'guard.inline.js'].map((name) => `stale  ${join(OUT, name)}`),
      );
    });
  });

  it('rejects an unknown guard mode with exit 2', () => {
    const { code, err } = cli(['build', '--guard-mode', 'loud']);
    expect(code).toBe(2);
    expect(err).toContain('--guard-mode must be one of throw, record, report, enforce');
  });
});

describe('release', () => {
  it('writes the first lock with revision 1, the hash, the injected time and the registry', () => {
    const { code, out } = cli(['release']);
    expect(code).toBe(0);
    const lock = readLock();
    expect(Object.keys(lock)).toEqual(['lockVersion', 'revision', 'policyHash', 'releasedAt', 'history', 'registry']);
    expect(lock).toMatchObject({ lockVersion: 2, revision: 1, releasedAt: '2026-03-04T05:06:07.000Z' });
    expect(lock.history).toEqual([
      {
        revision: 1,
        policyHash: lock.policyHash,
        releasedAt: '2026-03-04T05:06:07.000Z',
        consentPurposes: { analytics: 1, contributor_credit: 1 },
        otherPurposes: expect.any(Array),
        sendsReceipts: true,
      },
    ]);
    expect(lock.policyHash).toBe(jsonReport().policyHash);
    expect(lock.registry.purposes.map((purpose) => purpose.id)).toContain('analytics');
    expect(lock.registry.controller.name).toBe('Vacation Planner');
    expect(out).toContain('Released revision 1 on 2026-03-04T05:06:07.000Z');
    expect(out).toContain('First release.');
    expect(readFileSync(join(dir, 'privacy.lock.json'), 'utf8').endsWith('}\n')).toBe(true);
  });

  it('refuses with exit 0 when nothing changed, leaving the lock alone', () => {
    cli(['release']);
    const before = readFileSync(join(dir, 'privacy.lock.json'), 'utf8');
    const { code, out } = cli(['release'], { now: new Date('2030-01-01T00:00:00Z') });
    expect(code).toBe(0);
    expect(out).toContain('Nothing to release');
    expect(readFileSync(join(dir, 'privacy.lock.json'), 'utf8')).toBe(before);
  });

  it('treats a reordered registry as unchanged', () => {
    cli(['release']);
    writeRegistry(fixtureWith(['locales: [en, de]', 'locales: [de, en]']));
    expect(cli(['release']).out).toContain('Nothing to release');
  });

  it('bumps the revision and prints a changelog entry when visitors must be re-asked', () => {
    cli(['release']);
    writeRegistry(fixtureWith(LONGER_RETENTION, ANALYTICS_V2));
    const later = new Date('2026-06-01T00:00:00.000Z');
    const { code, out } = cli(['release'], { now: later });
    expect(code).toBe(0);
    expect(readLock()).toMatchObject({ revision: 2, releasedAt: later.toISOString() });
    expect(readLock().registry.purposes.find((purpose) => purpose.id === 'analytics')).toMatchObject({
      version: 2,
      retention: '730d',
    });
    expect(out).toContain('Released revision 2 on 2026-06-01T00:00:00.000Z');
    expect(out).toContain('purpose.retention_longer@purposes.analytics.retention');
    expect(out).toContain('Visitors will be asked to consent again: revision 1 -> 2.');
    expect(cli(['check']).out).toContain('No changes since revision 2');
  });

  it('keeps the revision when no consent purpose changed materially', () => {
    cli(['release']);
    writeRegistry(fixtureWith(ESSENTIAL_SHORTER));
    const { out } = cli(['release']);
    expect(readLock().revision).toBe(1);
    expect(out).toContain('Visitors will not be asked again: revision stays at 1.');
  });

  it('refuses with exit 1 when the check fails, leaving the lock alone', () => {
    cli(['release']);
    const before = readFileSync(join(dir, 'privacy.lock.json'), 'utf8');
    writeRegistry(fixtureWith(LONGER_RETENTION));
    const { code, err } = cli(['release']);
    expect(code).toBe(1);
    expect(err).toContain('release refused');
    expect(readFileSync(join(dir, 'privacy.lock.json'), 'utf8')).toBe(before);
  });

  it('consumes the acknowledgements and overrides it released', () => {
    cli(['release']);
    writeRegistry(fixtureWith(NEW_DPA_URL));
    const key = jsonReport().changes[0]!.key;
    writeReview({ $comment: 'reviewed by legal', overrides: { [key]: 'needs_confirmation' }, acknowledged: [key] });

    const { code, out } = cli(['release']);
    expect(code).toBe(0);
    expect(out).toContain('Cleared the overrides and acknowledgements in privacy.review.json.');
    expect(readJson('privacy.review.json')).toEqual({ $comment: 'reviewed by legal', overrides: {}, acknowledged: [] });
    // Nothing left to warn about.
    expect(jsonReport().warnings).toEqual([]);
  });

  it('does not create or rewrite a review file that has nothing to clear', () => {
    cli(['release']);
    expect(existsSync(join(dir, 'privacy.review.json'))).toBe(false);
  });
});

describe('command line', () => {
  it('prints help and exits 0 for --help, -h and <command> --help', () => {
    for (const args of [['--help'], ['-h'], ['build', '--help']]) {
      const { code, out } = cli(args);
      expect(code).toBe(0);
      expect(out).toContain('Usage: consent-kit <command> [options]');
    }
  });

  it('prints the package version for --version', () => {
    const { code, out } = cli(['--version']);
    expect(code).toBe(0);
    expect(out).toMatch(/^\d+\.\d+\.\d+\S*\n$/);
  });

  it('exits 2 with usage on stderr when no command is given', () => {
    const { code, out, err } = cli([]);
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).toContain('Usage: consent-kit');
  });

  it('exits 2 for an unknown command', () => {
    const { code, err } = cli(['deploy']);
    expect(code).toBe(2);
    expect(err).toContain('unknown command "deploy"');
  });

  it('exits 2 for an unknown option, a flag of another command, or a stray positional', () => {
    expect(cli(['check', '--frobnicate']).code).toBe(2);
    expect(cli(['check', '--out', 'x']).code).toBe(2);
    expect(cli(['release', '--json']).code).toBe(2);
    expect(cli(['check', 'extra']).code).toBe(2);
  });

  it('exits 2 when the registry file does not exist', () => {
    const { code, err } = cli(['check', '--registry', 'missing.yaml']);
    expect(code).toBe(2);
    expect(err).toContain('registry not found: missing.yaml');
  });

  it('exits 2 for a malformed lock or review file', () => {
    writeFileSync(join(dir, 'privacy.lock.json'), '{ not json');
    expect(cli(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('is not valid JSON') });

    writeFileSync(join(dir, 'privacy.lock.json'), JSON.stringify({ lockVersion: 3 }));
    expect(cli(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('lockVersion') });

    rmSync(join(dir, 'privacy.lock.json'));
    writeReview({ acknowledged: 'all of them' });
    expect(cli(['check'])).toMatchObject({ code: 2, err: expect.stringContaining('"acknowledged" must be an array') });
  });
});

describe('colour', () => {
  beforeEach(() => {
    cli(['release']);
    writeRegistry(fixtureWith(LONGER_RETENTION));
  });

  it('is off when stdout is not a TTY', () => {
    expect(cli(['check']).out).not.toContain(ESC);
  });

  it('is on for a TTY', () => {
    expect(cli(['check'], { isTTY: true }).out).toContain(ESC);
  });

  it('is off for a TTY when NO_COLOR is set', () => {
    expect(cli(['check'], { isTTY: true, env: { NO_COLOR: '1' } }).out).not.toContain(ESC);
  });

  it('never colours --json', () => {
    expect(cli(['check', '--json'], { isTTY: true }).out).not.toContain(ESC);
  });
});

describe('script-tag', () => {
  it('prints the consent-gated tag for a script artefact', () => {
    const { code, out, err } = cli(['script-tag', 'plausible_script']);
    expect(code).toBe(0);
    expect(out).toBe('<script type="text/plain" data-category="analytics" data-service="plausible" data-src="https://plausible.io/js/script.js"></script>\n');
    expect(err).toBe('');
  });

  it('reads the registry from --registry', () => {
    mkdirSync(join(dir, 'config'));
    writeFileSync(join(dir, 'config/privacy.registry.yaml'), FIXTURE);
    rmSync(join(dir, 'privacy.registry.yaml'));
    expect(cli(['script-tag', 'plausible_script']).code).toBe(2);
    expect(cli(['script-tag', 'plausible_script', '--registry', 'config/privacy.registry.yaml']).code).toBe(0);
    expect(cli(['script-tag', '--registry', 'config/privacy.registry.yaml', 'plausible_script']).code).toBe(0);
  });

  it('exits 2 without an artefact id, with two, or with one that is unknown or not a script', () => {
    expect(cli(['script-tag']).err).toContain('script-tag expects one artefact id');
    expect(cli(['script-tag']).code).toBe(2);
    expect(cli(['script-tag', 'a', 'b']).code).toBe(2);
    const unknown = cli(['script-tag', 'plausbile_script']);
    expect(unknown.code).toBe(2);
    expect(unknown.out).toBe('');
    expect(unknown.err).toContain('no artefact with id "plausbile_script"');
    expect(cli(['script-tag', 'cc_cookie']).err).toContain('not a script');
  });

  it('exits 1 with the validation errors when the registry is invalid', () => {
    writeRegistry(fixtureWith(UNKNOWN_PURPOSE));
    const { code, out } = cli(['script-tag', 'plausible_script']);
    expect(code).toBe(1);
    expect(out).toContain('nope');
    expect(out).not.toContain('<script');
  });
});

describe('audit', () => {
  /** Runs `consent-kit audit …` with a stand-in for the optional @consent-kit/audit package. */
  async function audit(args: string[], loadAudit: NonNullable<RunOptions['loadAudit']>) {
    let out = '';
    let err = '';
    const code = await run(['audit', ...args], {
      cwd: dir,
      stdout: { write: (text) => (out += text) },
      stderr: { write: (text) => (err += text) },
      env: {},
      loadAudit,
    });
    return { code, out, err };
  }

  it('hands the arguments to @consent-kit/audit, with this CLI\'s name, cwd and default registry', async () => {
    const calls: unknown[][] = [];
    const { code, out } = await audit(['https://site.example', '--page', '/', '--strict', '--json'], async () => ({
      run: async (argv, io) => {
        calls.push([argv, io?.cwd, io?.programName, io?.defaultRegistry]);
        io?.stdout?.write('report\n');
        return 1;
      },
    }));
    expect(code).toBe(1);
    expect(out).toBe('report\n');
    expect(calls).toEqual([[['https://site.example', '--page', '/', '--strict', '--json'], dir, 'consent-kit audit', 'privacy.registry.yaml']]);
  });

  it('prints an install hint and exits 2 when @consent-kit/audit is not installed', async () => {
    const { code, out, err } = await audit(['https://site.example'], async () => {
      throw Object.assign(new Error("Cannot find package '@consent-kit/audit' imported from /x/bin.js"), { code: 'ERR_MODULE_NOT_FOUND' });
    });
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).toContain('"consent-kit audit" needs the optional package @consent-kit/audit');
    expect(err).toContain('npm install --save-dev @consent-kit/audit');
    expect(err).toContain('npx playwright install chromium');
  });

  it('gives the same hint when playwright itself is missing, and rethrows anything else', async () => {
    const missingPlaywright = await audit([], async () => {
      throw Object.assign(new Error("Cannot find package 'playwright' imported from /x/audit/dist/index.js"), { code: 'ERR_MODULE_NOT_FOUND' });
    });
    expect(missingPlaywright.code).toBe(2);
    expect(missingPlaywright.err).toContain('npm install --save-dev @consent-kit/audit');
    await expect(audit([], async () => { throw new Error('syntax error in the audit'); })).rejects.toThrow('syntax error in the audit');
  });

  it('is never imported statically, so the audit and Playwright stay out of the bundled bin', () => {
    const srcDir = fileURLToPath(new URL('.', import.meta.url));
    for (const name of readdirSync(srcDir).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))) {
      const source = readFileSync(join(srcDir, name), 'utf8');
      expect(source, name).not.toMatch(/from\s+['"](@consent-kit\/audit|playwright)['"]/);
      expect(source, name).not.toMatch(/import\(\s*['"](@consent-kit\/audit|playwright)['"]/);
    }
    const manifest = JSON.parse(readFileSync(join(srcDir, '../package.json'), 'utf8')) as Record<string, Record<string, unknown> | undefined>;
    expect(manifest.dependencies).not.toHaveProperty('@consent-kit/audit');
    expect(manifest.peerDependencies).toHaveProperty('@consent-kit/audit');
    expect(manifest.peerDependenciesMeta?.['@consent-kit/audit']).toEqual({ optional: true });
  });

  it('is listed in the help', () => {
    const { out } = cli(['--help']);
    expect(out).toContain('audit');
    expect(out).toContain('script-tag');
    expect(out).toContain('@consent-kit/audit');
  });
});

describe('the importable API', () => {
  it('re-exports what a site build script needs', async () => {
    const api = await import('./index.ts');
    const parsed = api.parseRegistry(FIXTURE);
    if (!parsed.ok) throw new Error('fixture is invalid');
    expect(api.consentScriptTag(parsed.registry, 'plausible_script')).toContain('data-category="analytics"');
    expect(typeof api.consentEmbed).toBe('function');
    const manifest = api.guardManifest(parsed.registry);
    expect(api.renderInlineGuard({ manifest, mode: 'enforce' })).toContain('plausible_script');
    expect(api.contentSecurityPolicy(parsed.registry).header).toContain("script-src 'self'");
    expect(api.run).toBe(run);
  });
});
