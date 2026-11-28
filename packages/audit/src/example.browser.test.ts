/** End-to-end: real Chromium against examples/static-site, built and served as an adopter would. */
import { describe, expect, it } from 'vitest';
import { audit, errors, failed, failures, text, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

describe('the example site', () => {
  it('passes every check, with nothing undeclared and nothing unexercised', async () => {
    const report = await audit({});
    expect(text(report)).toContain('Audit passed');
    expect(report.checks.map((check) => [check.id, check.status])).toEqual([
      ['pre-consent-silence', 'pass'],
      ['reject-means-reject', 'pass'],
      ['grant-activates-declared', 'pass'],
      ['withdrawal-cleans-up', 'pass'],
      ['gpc-honoured', 'pass'],
      ['undeclared-drift', 'pass'],
      ['banner-ux', 'pass'],
      ['consent-receipts', 'pass'],
      ['subject-requests', 'pass'],
      ['attribute-drift', 'pass'],
      ['unexercised', 'pass'],
      ['guard-installed', 'pass'],
      ['csp-violations', 'pass'],
    ]);
    // The policy the site runs under is the strict default; the one deviation is automatic.
    expect(report.csp.deviations.map((deviation) => [deviation.directive, deviation.kind, deviation.origin])).toEqual([
      ['upgrade-insecure-requests', 'directive-omitted', 'automatic'],
    ]);
    expect(report.ok).toBe(true);
    expect(report.coverage.exercised).toEqual(
      ['acme_collect', 'acme_id', 'acme_last_page', 'acme_script', 'acme_video_embed', 'cc_cookie', 'theme'],
    );
    expect(report.coverage).toMatchObject({ unexercised: [], undeclared: [], wrongPurpose: [], attributeDrift: [] });
  }, TIMEOUT);

  it('also passes with the guard in enforce mode', async () => {
    const report = await audit({ guardMode: 'enforce' });
    expect(failures(report)).toEqual([]);
    expect(report.coverage.unexercised).toEqual([]);
  }, TIMEOUT);

  it('warns about a declaration no page exercises, and fails on it with strict', async () => {
    // Without the theme-toggle step nothing ever writes the declared `theme` key.
    const lenient = await audit({}, { exercise: undefined, checks: ['undeclared-drift', 'unexercised'] });
    expect(lenient.ok).toBe(true);
    expect(lenient.checks.find((check) => check.id === 'unexercised')?.status).toBe('warn');

    const strict = await audit({}, { exercise: undefined, strict: true });
    expect(failed(strict)).toEqual(['unexercised']);
    expect(errors(strict, 'unexercised')).toHaveLength(1);
    expect(errors(strict, 'unexercised')[0]).toMatchObject({ code: 'unexercised', artefact: 'theme' });
    expect(text(strict)).toContain('localStorage key "theme" (artefact "theme") is declared but was never observed');
  }, TIMEOUT);
});
