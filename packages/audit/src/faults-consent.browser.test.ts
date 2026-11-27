/**
 * End-to-end: real Chromium against deliberately broken copies of the example
 * site. Each fault must fail exactly the check that owns it, with a message that
 * names the culprit.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addScript, edit, editPages } from './testing/example-site.ts';
import { audit, errors, failed, findings, loadAnalytics, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

describe('a broken consent flow fails exactly the check that owns the fault', () => {
  it('1. pre-consent silence: a declared analytics tag that loads before any decision', async () => {
    const report = await audit({
      breakSite: (dir, vendor) =>
        addScript(dir, `if (!/(?:^|; )cc_cookie=/.test(document.cookie) && navigator.globalPrivacyControl !== true) { ${loadAnalytics(vendor)} }`),
    });
    expect(failed(report)).toEqual(['pre-consent-silence']);
    const messages = errors(report, 'pre-consent-silence').map((finding) => finding.message);
    expect(messages.some((m) => /script http:\/\/127\.0\.0\.1:\d+\/analytics\.js \(artefact "acme_script"\) was requested before any decision on \/; it needs consent to: analytics\./.test(m))).toBe(true);
    expect(errors(report, 'pre-consent-silence').map((finding) => finding.artefact)).toContain('acme_collect');
    // The guard (record mode) stopped the cookie write; the audit says so instead of staying silent.
    expect(findings(report, 'pre-consent-silence').some((finding) => finding.code === 'guard-blocked' && finding.key === '_acme_id')).toBe(true);
  }, TIMEOUT);

  it('2. reject means reject: a beacon to the analytics endpoint once everything is rejected', async () => {
    const report = await audit({
      breakSite: (dir, vendor) =>
        addScript(
          dir,
          `var m = document.cookie.match(/(?:^|; )cc_cookie=([^;]*)/);
           if (m && JSON.parse(decodeURIComponent(m[1])).categories.length === 1) navigator.sendBeacon(${JSON.stringify(`${vendor}/collect`)}, 'rejected');`,
        ),
    });
    expect(failed(report)).toEqual(['reject-means-reject']);
    expect(errors(report, 'reject-means-reject')).toHaveLength(1);
    expect(errors(report, 'reject-means-reject')[0]).toMatchObject({ code: 'wrong-purpose', artefact: 'acme_collect', phase: 'after rejecting' });
    expect(errors(report, 'reject-means-reject')[0]?.message).toMatch(/request to http:\/\/127\.0\.0\.1:\d+\/collect \(artefact "acme_collect"\) was requested after rejecting on /);
  }, TIMEOUT);

  it('3. grant activates exactly what is declared: the analytics tag is filed under the media category', async () => {
    const report = await audit({
      breakSite: (dir) =>
        editPages(dir, (html) => html.replace('data-category="analytics" data-service="acme-analytics"', 'data-category="media" data-service="acme-video"')),
    });
    expect(failed(report)).toEqual(['grant-activates-declared']);
    const grant = errors(report, 'grant-activates-declared');
    // Extra: granting media runs the analytics tag.
    expect(grant.filter((f) => f.code === 'wrong-purpose' && f.category === 'media').map((f) => f.artefact).sort()).toEqual(['acme_collect', 'acme_script']);
    expect(grant.find((f) => f.artefact === 'acme_script' && f.category === 'media')?.message).toMatch(/^extra: granting only "media" also activated script http:\/\/127\.0\.0\.1:\d+\/analytics\.js \(artefact "acme_script"\), which needs consent to: analytics\.$/);
    // Missing: granting analytics activates nothing.
    expect(grant.filter((f) => f.code === 'missing' && f.category === 'analytics').map((f) => f.artefact).sort()).toEqual(['acme_collect', 'acme_id', 'acme_last_page', 'acme_script']);
    expect(grant.find((f) => f.artefact === 'acme_id')?.message).toContain('missing: cookie "_acme_id" (artefact "acme_id") is declared for "analytics" but was not observed after granting it');
  }, TIMEOUT);

  it('4. withdrawal cleans up: the vendor cookie and storage key survive a withdrawal', async () => {
    const report = await audit({
      breakSite: (dir) =>
        edit(join(dir, 'assets/site.js'), (js) => {
          // Neither CookieConsent's autoClear nor the facade's clearUnconsented() runs on withdrawal.
          const noAutoClear = js.replace('autoClearCookies: true', 'autoClearCookies: false');
          const noClear = noAutoClear.replace(/^\s*storage\.clearUnconsented\(\);\n/m, '');
          if (noAutoClear === js || noClear === noAutoClear) throw new Error('the withdrawal fault no longer applies to site.js');
          return noClear;
        }),
    });
    expect(failed(report)).toEqual(['withdrawal-cleans-up']);
    const leftovers = errors(report, 'withdrawal-cleans-up');
    expect(leftovers.map((f) => [f.code, f.artefact, f.category]).sort()).toEqual([
      ['not-cleaned', 'acme_id', 'analytics'],
      ['not-cleaned', 'acme_last_page', 'analytics'],
    ]);
    expect(leftovers.find((f) => f.artefact === 'acme_id')?.message).toContain('cookie "_acme_id" (artefact "acme_id") was still present after withdrawing "analytics"');
  }, TIMEOUT);

  it('5. GPC honoured: a GPC code path that skips the banner and loads analytics anyway', async () => {
    const report = await audit({
      breakSite: (dir, vendor) => addScript(dir, `if (navigator.globalPrivacyControl === true) { ${loadAnalytics(vendor)} }`),
    });
    expect(failed(report)).toEqual(['gpc-honoured']);
    expect(errors(report, 'gpc-honoured').map((f) => f.artefact).sort()).toEqual(['acme_collect', 'acme_script']);
    expect(errors(report, 'gpc-honoured')[0]?.message).toContain('with the GPC signal set');
  }, TIMEOUT);
});
