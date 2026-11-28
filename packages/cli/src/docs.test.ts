import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DocumentsReport } from '@consent-kit/documents';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './cli.ts';

const FIXTURE = readFileSync(fileURLToPath(new URL('../../schema/fixtures/vacation-planner.registry.yaml', import.meta.url)), 'utf8');
const NOW = new Date('2026-03-04T05:06:07.000Z');

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'consent-kit-docs-'));
  writeFileSync(join(dir, 'privacy.registry.yaml'), FIXTURE);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function cli(args: string[]) {
  let out = '';
  let err = '';
  const code = run(args, { cwd: dir, stdout: { write: (text) => (out += text) }, stderr: { write: (text) => (err += text) }, now: () => NOW, env: {} });
  return { code, out, err };
}

const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const writeDocumentsFile = (value: unknown) => writeFileSync(join(dir, 'privacy.documents.json'), JSON.stringify(value));

describe('docs', () => {
  it('writes every document for every locale and prints the report', () => {
    const { code, out, err } = cli(['docs']);
    expect(code).toBe(0);
    expect(err).toBe('');
    expect(readdirSync(join(dir, 'privacy-docs')).sort()).toEqual([
      'cookies.de.json',
      'cookies.de.md',
      'cookies.en.json',
      'cookies.en.md',
      'field-notices.de.json',
      'field-notices.en.json',
      'privacy-policy.de.md',
      'privacy-policy.en.md',
      'processors.de.json',
      'processors.de.md',
      'processors.en.json',
      'processors.en.md',
      'ropa.de.csv',
      'ropa.de.md',
      'ropa.en.csv',
      'ropa.en.md',
    ]);
    expect(out).toContain(`created  ${join('privacy-docs', 'privacy-policy.en.md')}`);
    expect(out).toMatch(/unreviewed {2}\d+ phrase texts in use have not been legally reviewed \(\d+ de, \d+ en\)\. The documents are stamped as unreviewed drafts\./);
    expect(out).not.toMatch(/^(required|advisory) /m);
    expect(out).toContain('0 required gaps, 0 advisory gaps.');
    expect(out).toContain('Generated text is not legal advice.');
    expect(out).toMatch(/Wrote the documents of revision 1 \(policy [0-9a-f]{12}\): 16 written, 0 unchanged\./);
  });

  it('stamps the documents with the policy hash and revision of the check', () => {
    cli(['docs']);
    const policyHash = (JSON.parse(cli(['check', '--json']).out) as { policyHash: string }).policyHash;
    const policy = read('privacy-docs/privacy-policy.en.md');
    expect(policy).toContain(`policy=${policyHash} revision=1`);
    expect(policy).toContain('> **Unreviewed draft');
    expect(policy).toContain('# Privacy policy');
  });

  it('is deterministic: a second run writes nothing, and --check passes', () => {
    cli(['docs']);
    const second = cli(['docs']);
    expect(second.out).toContain('0 written, 16 unchanged');
    const check = cli(['docs', '--check']);
    expect(check.code).toBe(0);
    expect(check.out).toContain('16 documents in privacy-docs are up to date (revision 1).');
  });

  it('--check writes nothing and fails while documents are missing or stale', () => {
    const missing = cli(['docs', '--check']);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain(`missing  ${join('privacy-docs', 'cookies.de.json')}`);
    expect(missing.err).toContain('16 documents out of date; run "consent-kit docs"');
    expect(readdirSync(dir)).toEqual(['privacy.registry.yaml']);

    cli(['docs']);
    writeFileSync(join(dir, 'privacy-docs/ropa.en.csv'), 'edited by hand\n');
    const stale = cli(['docs', '--check']);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain(`stale  ${join('privacy-docs', 'ropa.en.csv')}`);
    expect(stale.err).toContain('1 document out of date');
  });

  it('writes, checks and lists the imprint only when the registry declares one', () => {
    writeFileSync(join(dir, 'privacy.registry.yaml'), `${FIXTURE}\nimprint:\n  phone: "+49 30 1234567"\n`);
    const { code, out } = cli(['docs']);
    expect(code).toBe(0);
    expect(out).toContain(`created  ${join('privacy-docs', 'imprint.de.md')}`);
    expect(out).toContain(`created  ${join('privacy-docs', 'imprint.en.md')}`);
    expect(out).toContain('18 written, 0 unchanged');
    expect(read('privacy-docs/imprint.de.md')).toContain('# Impressum\n\n## Angaben gemäß § 5 DDG\n\n**Vacation Planner**');
    expect(cli(['docs', '--check']).out).toContain('18 documents in privacy-docs are up to date');

    writeFileSync(join(dir, 'privacy-docs/imprint.de.md'), 'edited by hand\n');
    const stale = cli(['docs', '--check']);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain(`stale  ${join('privacy-docs', 'imprint.de.md')}`);
  });

  it('refuses an imprint without the postal address it needs', () => {
    writeFileSync(join(dir, 'privacy.registry.yaml'), `${FIXTURE.replace('  address: Beispielweg 12, 10115 Berlin, Germany\n', '')}\nimprint:\n  phone: "+49 30 1234567"\n`);
    const { code, out, err } = cli(['docs']);
    expect(code).toBe(1);
    expect(out).toContain('imprint/missing-controller-address');
    expect(err).toContain('docs refused: the check failed');
  });

  it('honours --out and --registry', () => {
    writeFileSync(join(dir, 'other.yaml'), FIXTURE);
    expect(cli(['docs', '--registry', 'other.yaml', '--out', 'public/legal']).code).toBe(0);
    expect(readdirSync(join(dir, 'public/legal'))).toContain('privacy-policy.de.md');
  });

  it('--require-reviewed fails and writes nothing while a used phrase is unreviewed', () => {
    const { code, out, err } = cli(['docs', '--require-reviewed']);
    expect(code).toBe(1);
    expect(out).toContain('error       unreviewed_phrases');
    expect(err).toContain('docs refused: --require-reviewed is set and unreviewed phrase texts are in use');
    expect(readdirSync(dir)).toEqual(['privacy.registry.yaml']);
  });

  it('--json prints the documents report', () => {
    const report = JSON.parse(cli(['docs', '--json']).out) as DocumentsReport;
    expect(report.ok).toBe(true);
    expect(report.locales).toEqual(['en', 'de']);
    expect(report.unreviewedPhrases[0]).toMatchObject({ id: 'basis.consent', locale: 'de', source: 'library' });
    expect(report.gaps).toEqual([]);
    expect(report.slots).toEqual({ filled: [], notApplicable: [] });
  });

  it('lists what a registry leaves to the documents as advisory gaps', () => {
    writeFileSync(join(dir, 'privacy.registry.yaml'), FIXTURE.replace('  address: Beispielweg 12, 10115 Berlin, Germany\n', ''));
    const { code, out } = cli(['docs']);
    expect(code).toBe(0);
    expect(out).toContain('advisory    controller.address  The controller has no postal address');
    expect(out).toContain('0 required gaps, 1 advisory gap.');
  });

  it('reads the intro, phrase overrides and links from privacy.documents.json and flags every override', () => {
    writeDocumentsFile({
      slots: { intro: { en: 'This notice covers vacation-planner.example.', de: 'Diese Erklärung gilt für vacation-planner.example.' } },
      phrases: { 'policy.title': { en: 'Privacy notice' } },
      cookieTableLinks: { en: '/privacy/cookies' },
    });
    const { code, out } = cli(['docs']);
    expect(code).toBe(0);
    expect(out).toContain('override    policy.title (en, unreviewed): "Privacy notice" replaces "Privacy policy"');
    const policy = read('privacy-docs/privacy-policy.en.md');
    expect(policy).toContain('# Privacy notice\n\nThis notice covers vacation-planner.example.\n\n## 1. Controller');
    expect(policy).toContain('(/privacy/cookies)');
    expect(policy).toContain('- Categories of data: Email address');
  });

  it('refuses a documents file that still carries what moved into the registry, and says where it went', () => {
    writeDocumentsFile({ labels: { dataCategories: { email: { en: 'Email address', de: 'E-Mail-Adresse' } } } });
    const labels = cli(['docs']);
    expect(labels.code).toBe(2);
    expect(labels.err).toContain('"labels" is no longer read. Move "labels.dataCategories" to the registry\'s top-level "dataCategories"');

    writeDocumentsFile({ slots: { dpo: false } });
    const slot = cli(['docs']);
    expect(slot.code).toBe(1);
    expect(slot.err).toContain('docs refused: slot "dpo" no longer exists and was not used: this information now belongs in the registry, as controller.dpo');
  });

  it('refuses an unknown slot, an unusable override and a malformed documents file', () => {
    writeDocumentsFile({ slots: { dpoo: { en: 'x' } } });
    const unknown = cli(['docs']);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('docs refused: slot "dpoo" does not exist');

    writeDocumentsFile({ phrases: { 'duration.days': { en: '{n} days' } } });
    const rejected = cli(['docs']);
    expect(rejected.code).toBe(1);
    expect(rejected.out).toContain('error       override_rejected');

    writeDocumentsFile({ slotz: {} });
    const malformed = cli(['docs']);
    expect(malformed.code).toBe(2);
    expect(malformed.err).toContain('privacy.documents.json: unknown key "slotz"');

    writeFileSync(join(dir, 'privacy.documents.json'), '{');
    expect(cli(['docs']).code).toBe(2);
    expect(readdirSync(dir).sort()).toEqual(['privacy.documents.json', 'privacy.registry.yaml']);
  });

  it('refuses when the check fails', () => {
    writeFileSync(join(dir, 'privacy.registry.yaml'), FIXTURE.replace('purposes: [analytics]', 'purposes: [nope]'));
    const { code, err } = cli(['docs']);
    expect(code).toBe(1);
    expect(err).toContain('docs refused: the check failed');
  });

  it('adds the changelog entry when the registry has changed since the last release', () => {
    expect(cli(['release']).code).toBe(0);
    cli(['docs']);
    expect(readdirSync(join(dir, 'privacy-docs')).some((name) => name.startsWith('changelog-entry.'))).toBe(false);

    writeFileSync(join(dir, 'privacy.registry.yaml'), FIXTURE.replace('retention: 182d', 'retention: 90d'));
    const { code, out } = cli(['docs']);
    expect(code).toBe(0);
    expect(out).toContain(`created  ${join('privacy-docs', 'changelog-entry.en.md')}`);
    const entry = read('privacy-docs/changelog-entry.en.md');
    expect(entry).toContain('You will not be asked again; the choices you have made remain in effect.');
    expect(entry).toContain('- “Essential”: the storage period changed from “182 days” to “90 days”.');
    expect(entry).toContain('Previous version (policy hash): `');
  });

  it('is listed in the help', () => {
    const { out } = cli(['--help']);
    expect(out).toContain('docs      Run check, then write the privacy documents');
    expect(out).toContain('--require-reviewed');
    expect(out).toContain('privacy.documents.json');
  });
});
