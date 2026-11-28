/**
 * End-to-end: the strict Content-Security-Policy in real Chromium. What the registry does
 * not declare is blocked and reported as drift with an entry to paste; what it declares
 * loads; and what the page itself does against its policy fails the setup check.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editPages } from './testing/example-site.ts';
import { audit, errors, failed, failures, findings, text, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

/** The fake vendor also serves a stylesheet and a font. (Any bytes do: the request is what is audited.) */
const serveBrand = (vendorDir: string): void => {
  mkdirSync(join(vendorDir, 'brand'), { recursive: true });
  writeFileSync(join(vendorDir, 'brand/brand.css'), 'h1 { letter-spacing: 0.01em; }\n');
  writeFileSync(join(vendorDir, 'brand/brand.woff2'), 'not really a font\n');
};

/**
 * Every page links the vendor's stylesheet, and a first-party stylesheet whose @font-face
 * loads the vendor's font. (The font has to be asked for by a stylesheet the policy lets
 * through, or the browser never gets as far as requesting it.)
 */
const useBrand = (siteDir: string, vendor: string): void => {
  writeFileSync(
    join(siteDir, 'assets/brand-font.css'),
    `@font-face { font-family: Brand; src: url(${JSON.stringify(`${vendor}/brand/brand.woff2`)}) format('woff2'); }\nh1 { font-family: Brand, sans-serif; }\n`,
  );
  editPages(siteDir, (html) =>
    html.replace('</head>', `  <link rel="stylesheet" href="${vendor}/brand/brand.css" />\n    <link rel="stylesheet" href="/assets/brand-font.css" />\n  </head>`),
  );
};

const DECLARED = `
  - id: brand_css
    kind: stylesheet
    src: http://127.0.0.1:4174/brand/brand.css
    processor: acme-video
    purposes: [essential]

  - id: brand_font
    kind: font
    src: http://127.0.0.1:4174/brand/
    processor: acme-video
    purposes: [essential]

collectionPoints: []`;

describe('the strict Content-Security-Policy in a browser', () => {
  it('blocks an undeclared third-party stylesheet and font, and the audit reports both as drift with an entry to paste', async () => {
    const report = await audit({ breakVendor: serveBrand, breakSite: useBrand });
    expect(failed(report)).toEqual(['undeclared-drift']);
    const drift = errors(report, 'undeclared-drift');
    expect(drift.map((finding) => [finding.code, finding.kind, finding.key?.replace(/:\d+/, ':PORT')]).sort()).toEqual([
      ['undeclared', 'request', 'http://127.0.0.1:PORT/brand/brand.css'],
      ['undeclared', 'request', 'http://127.0.0.1:PORT/brand/brand.woff2'],
    ]);
    for (const finding of drift) expect(finding.message).toContain('was attempted (and blocked by the Content-Security-Policy)');
    expect(drift.find((finding) => finding.key?.endsWith('.css'))?.registryEntry).toMatch(
      /^- id: x-127-0-0-1-\d+-brand-brand-css\n  kind: stylesheet\n  src: "http:\/\/127\.0\.0\.1:\d+\/brand\/brand\.css"\n  processor: TODO\n  purposes: \[TODO\]$/,
    );
    expect(drift.find((finding) => finding.key?.endsWith('.woff2'))?.registryEntry).toMatch(/\n  kind: font\n  src: "http:\/\/127\.0\.0\.1:\d+\/brand\/brand\.woff2"\n  processor: TODO\n/);
    // A refused request is drift, not a violation by the page's own markup.
    expect(findings(report, 'csp-violations')).toEqual([]);
  }, TIMEOUT);

  it('lets the same stylesheet and font through once the registry declares them, and everything passes', async () => {
    const report = await audit({
      breakVendor: serveBrand,
      breakSite: useBrand,
      editRegistry: (yaml) => yaml.replace('\ncollectionPoints: []', DECLARED),
    });
    expect(failures(report)).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.coverage.undeclared).toEqual([]);
    expect(report.coverage.exercised).toEqual(expect.arrayContaining(['brand_css', 'brand_font']));
    expect(report.coverage.unexercised).toEqual([]);
    expect(report.checks.find((check) => check.id === 'csp-violations')?.status).toBe('pass');
  }, TIMEOUT);

  it('fails the setup check when the page itself uses inline styles, an inline handler or eval', async () => {
    const report = await audit({
      breakSite: (dir) => {
        writeFileSync(join(dir, 'assets/evil.js'), "try { eval('1 + 1'); } catch (error) { /* refused */ }\n");
        editPages(dir, (html) =>
          html
            .replace('</head>', '  <style>h1 { color: rebeccapurple; }</style>\n    <script src="/assets/evil.js" defer></script>\n  </head>')
            .replace('<main>', '<main>\n<p style="margin: 0" onclick="void 0">inline</p>'),
        );
      },
    });
    expect(failed(report)).toEqual(['csp-violations']);
    const violations = errors(report, 'csp-violations');
    expect(violations.filter((finding) => finding.page === '/').map((finding) => finding.key)).toEqual(['script-src eval', 'script-src-attr inline', 'style-src-attr inline', 'style-src-elem inline']);
    // The subject-requests check also opens the request page, which carries the same fault.
    expect(new Set(violations.map((finding) => finding.page))).toEqual(new Set(['/', '/about.html', '/privacy-request.html', '/video.html']));
    expect(text(report)).toContain('refused an inline <style> element (style-src-elem)');
  }, TIMEOUT);

  it('reports a loosening the registry asks for as a deviation, and the loosened page then passes', async () => {
    const report = await audit({
      breakSite: (dir) => editPages(dir, (html) => html.replace('<main>', '<main>\n<p style="margin: 0">inline</p>')),
      editRegistry: (yaml) =>
        `${yaml}\ncsp:\n  allow:\n    - directive: style-src\n      sources: ["'unsafe-inline'"]\n      reason: Test only. A legacy widget sets style attributes.\n`,
    });
    expect(failures(report)).toEqual([]);
    expect(report.csp.level).toBe('loosened');
    expect(text(report)).toContain("  style-src also allows 'unsafe-inline': Test only. A legacy widget sets style attributes.");
  }, TIMEOUT);
});
