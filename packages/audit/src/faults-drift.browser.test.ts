/**
 * End-to-end: real Chromium against deliberately broken copies of the example
 * site. Each fault must fail exactly the check that owns it, with a message that
 * names the culprit.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addScript, addStylesheet, edit, editPages } from './testing/example-site.ts';
import { audit, errors, failed, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

describe('drift and banner faults fail exactly the check that owns the fault', () => {
  it('6. undeclared drift: a hard-coded tracker tag, an undeclared cookie and an undeclared storage key', async () => {
    const tracker = (vendor: string) => `http://localhost:${new URL(vendor).port}/analytics.js`;
    const report = await audit({
      breakSite: (dir, vendor) => {
        editPages(dir, (html) => html.replace('</head>', `  <script src="${tracker(vendor)}"></script>\n  </head>`));
        addScript(
          dir,
          `document.cookie = '_tracker=1; Path=/; Max-Age=' + 30 * 86400; localStorage.setItem('tracker_seen', '1');
           fetch(${JSON.stringify(`http://localhost:${new URL(vendor).port}/collect`)}, { method: 'POST', body: 'x', mode: 'no-cors' }).catch(function () {});`,
        );
      },
    });
    expect(failed(report)).toEqual(['undeclared-drift']);
    const drift = errors(report, 'undeclared-drift');
    expect(drift.map((f) => [f.code, f.kind, f.key?.replace(/:\d+/, ':PORT')]).sort()).toEqual([
      ['undeclared', 'cookie', '_tracker'],
      ['undeclared', 'localStorage', 'tracker_seen'],
      // The CSP refuses this fetch before any request exists; the audit learns of it from the violation event.
      ['undeclared', 'request', 'http://localhost:PORT/collect'],
      ['undeclared', 'script', 'http://localhost:PORT/analytics.js'],
    ]);
    expect(drift.find((f) => f.key === '_tracker')?.registryEntry).toBe(
      ['- id: tracker', '  kind: cookie', '  name: "_tracker"', '  duration: 30d', '  sameSite: Lax', '  purposes: [TODO]'].join('\n'),
    );
    const script = drift.find((f) => f.kind === 'script');
    // The generated CSP stopped the tag; the audit still reports that the page tries to load it.
    expect(script?.message).toContain('was attempted (and blocked by the Content-Security-Policy) before any decision on /');
    expect(script?.registryEntry).toMatch(/^- id: localhost-\d+-analytics-js\n  kind: script\n  src: "http:\/\/localhost:\d+\/analytics\.js"\n  processor: TODO\n  purposes: \[TODO\]$/);
    expect(report.coverage.undeclared).toHaveLength(4);
  }, TIMEOUT);

  it('7. banner UX: the Reject button is hidden on the first layer', async () => {
    const report = await audit({
      breakSite: (dir) => addStylesheet(dir, '#cc-main .cm [data-role="necessary"] { display: none; }\n'),
    });
    expect(failed(report)).toEqual(['banner-ux']);
    expect(errors(report, 'banner-ux')).toHaveLength(1);
    expect(errors(report, 'banner-ux')[0]).toMatchObject({ code: 'button-missing' });
    expect(errors(report, 'banner-ux')[0]?.message).toContain('the first layer of the banner has no visible Reject button');
  }, TIMEOUT);

  it('7. banner UX: a de-emphasised Reject button and a page without the footer link', async () => {
    const report = await audit({
      breakSite: (dir) => {
        addStylesheet(dir, '#cc-main .cm [data-role="necessary"] { background: transparent; border-color: transparent; color: #9aa0a6; font-size: 9px; }\n');
        edit(join(dir, 'about.html'), (html) => html.replace(' data-cc="show-preferencesModal"', ''));
      },
    });
    expect(failed(report)).toEqual(['banner-ux']);
    expect(errors(report, 'banner-ux').map((f) => [f.code, f.page])).toEqual([
      ['unequal-weight', '/'],
      ['preferences-unreachable', '/about.html'],
    ]);
    const weight = errors(report, 'banner-ux')[0]?.message ?? '';
    expect(weight).toContain('font size: "Accept all" 13px vs "Reject all" 9px');
    expect(weight).toContain('contrast against the banner');
  }, TIMEOUT);

  it('guard installed: the inline guard is not byte-for-byte what the CSP hash covers (one extra space)', async () => {
    const report = await audit({
      // What an HTML formatter or a template with different whitespace does to the inlined guard.
      breakSite: (dir) => editPages(dir, (html) => html.replace('<script>;', '<script> ;')),
    });
    expect(failed(report)).toEqual(['guard-installed']);
    const findings = errors(report, 'guard-installed');
    expect(findings.map((f) => [f.code, f.page])).toEqual([
      ['guard-not-installed', '/'],
      ['guard-not-installed', '/about.html'],
      // Opened by the subject-requests check to reach the form.
      ['guard-not-installed', '/privacy-request.html'],
      ['guard-not-installed', '/video.html'],
    ]);
    expect(findings[0]?.message).toContain('the browser refused to run it');
    expect(findings[0]?.message).toContain('byte-for-byte');
    // The refused inline script is the site's own page, not an undeclared third party.
    expect(report.coverage.undeclared).toEqual([]);
  }, TIMEOUT);

  it('attribute drift: the vendor cookie outlives its declared duration', async () => {
    const report = await audit({
      breakVendor: (dir) => edit(join(dir, 'analytics.js'), (js) => js.replace('COOKIE_DAYS = 90', 'COOKIE_DAYS = 365')),
    });
    expect(failed(report)).toEqual(['attribute-drift']);
    expect(errors(report, 'attribute-drift')).toHaveLength(1);
    expect(errors(report, 'attribute-drift')[0]?.message).toMatch(/^cookie "_acme_id" \(artefact "acme_id"\): it expires in 365 days, longer than the declared 90 days\./);
    expect(report.coverage.attributeDrift).toHaveLength(1);
  }, TIMEOUT);
});
