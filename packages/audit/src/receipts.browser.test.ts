/**
 * End-to-end: real Chromium against the example site, whose registry sends consent
 * receipts to its own server (`receipts.endpoint: /consent-receipts`).
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addScript, edit } from './testing/example-site.ts';
import { auditWithSite, errors, findings, text, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

const only = { checks: ['consent-receipts'] as const };
const RECEIPT_FIELDS = ['accepted', 'consentId', 'event', 'policyHash', 'rejected', 'revision', 'timestamp'];

describe('consent receipts', () => {
  it('accepting, rejecting and withdrawing each POST exactly one receipt of the documented shape', async () => {
    const { report, receipts } = await auditWithSite({}, { checks: ['consent-receipts'] });
    expect(findings(report, 'consent-receipts')).toEqual([]);
    expect(report.checks.find((check) => check.id === 'consent-receipts')?.status).toBe('pass');
    expect(report.receipts).toEqual({ endpoint: '/consent-receipts' });

    // What the site's server got: accept (first), withdraw (change), reject (first).
    const bodies = receipts.map((body) => JSON.parse(body) as Record<string, unknown>);
    expect(bodies.map((body) => body.event).sort()).toEqual(['change', 'first', 'first']);
    for (const body of bodies) expect(Object.keys(body).sort()).toEqual(RECEIPT_FIELDS);
    const accepted = bodies.find((body) => body.event === 'first' && (body.accepted as unknown[]).length > 0);
    expect(accepted).toMatchObject({ accepted: [{ purpose: 'analytics', version: 1 }, { purpose: 'media', version: 1 }], rejected: [], revision: 1 });
  }, TIMEOUT);

  it('fails when the page sends no receipt', async () => {
    const { report } = await auditWithSite(
      { breakSite: (dir) => edit(join(dir, 'assets/site.js'), (js) => js.replace('installConsentReceipts(consentReceipts);', '')) },
      only,
    );
    expect(errors(report, 'consent-receipts').map((finding) => finding.code)).toEqual(['receipt-missing', 'receipt-missing', 'receipt-missing']);
    expect(errors(report, 'consent-receipts').map((finding) => finding.message)).toContainEqual(
      expect.stringMatching(/^rejecting all sent no consent receipt to http:\/\/localhost:\d+\/consent-receipts; every decision must POST exactly one\.$/),
    );
    expect(report.ok).toBe(false);
  }, TIMEOUT);

  it('fails when a decision is reported twice', async () => {
    const { report } = await auditWithSite(
      {
        breakSite: (dir) =>
          addScript(dir, `window.addEventListener('cc:onFirstConsent', function () { navigator.sendBeacon('/consent-receipts', '{}'); });`),
      },
      only,
    );
    const codes = errors(report, 'consent-receipts').map((finding) => finding.code);
    expect(codes).toEqual(['receipt-duplicate', 'receipt-duplicate']);
    expect(errors(report, 'consent-receipts')[0]?.message).toContain('sent 2 consent receipts');
  }, TIMEOUT);

  it('with the opt-out: states it and its reason in the report, and sends nothing', async () => {
    const reason = 'The example has no server-side storage yet, see issue 42.';
    const { report, receipts } = await auditWithSite(
      {
        editRegistry: (yaml) => {
          const edited = yaml.replace('receipts:\n  endpoint: /consent-receipts\n', `receipts:\n  optOut:\n    reason: ${reason}\n`);
          if (edited === yaml) throw new Error('the example registry no longer declares the receipt endpoint this test replaces');
          return edited;
        },
      },
      only,
    );
    const check = report.checks.find((result) => result.id === 'consent-receipts');
    expect(check?.status).toBe('warn');
    expect(check?.findings).toMatchObject([{ severity: 'warning', code: 'receipts-opted-out' }]);
    expect(check?.findings[0]?.message).toContain(`Reason given: ${reason}`);
    expect(text(report)).toContain(`CONSENT RECEIPTS NOT KEPT: the registry opts out. Reason given: ${reason}`);
    expect(report.receipts).toEqual({ optOut: { reason } });
    expect(report.ok).toBe(true);
    expect(receipts).toEqual([]);
  }, TIMEOUT);
});
