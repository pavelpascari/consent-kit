/**
 * Shared by the browser tests: one Chromium per test file, and `audit()`, which
 * builds a (possibly broken) copy of the example site, audits it and tears it down.
 */
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll } from 'vitest';
import { runAudit } from '../audit.ts';
import { renderReport } from '../render.ts';
import type { AuditOptions, AuditReport, CheckId, Finding } from '../types.ts';
import { EXAMPLE_PAGES, startExample, type ExampleOptions } from './example-site.ts';

/** Real Chromium, a real build and two servers per test: far beyond vitest's default 5 s. */
export const TIMEOUT = 120_000;

let browser: Browser | undefined;

/** Call once at the top of a browser test file. */
export function useBrowser(): void {
  beforeAll(async () => {
    browser = await chromium.launch();
  }, TIMEOUT);
  afterAll(async () => {
    await browser?.close();
  });
}

/** The example's one project-specific interaction: the theme toggle writes the `theme` key. */
export const clickThemeToggle = async (page: Page): Promise<void> => {
  await page.click('#theme-toggle');
};

export async function audit(example: ExampleOptions, options: Partial<AuditOptions> = {}): Promise<AuditReport> {
  return (await auditWithSite(example, options)).report;
}

/** `audit`, plus what the example's own server received: the consent receipts. */
export async function auditWithSite(example: ExampleOptions, options: Partial<AuditOptions> = {}): Promise<{ report: AuditReport; receipts: string[] }> {
  const site = await startExample(example);
  try {
    const report = await runAudit({ url: site.url, registry: site.registry, presets: site.presets, pages: EXAMPLE_PAGES, browser, exercise: clickThemeToggle, ...options });
    return { report, receipts: [...site.receipts] };
  } finally {
    await site.close();
  }
}

/**
 * The failed checks with their error messages: for asserting a clean run, so that a failure
 * says what went wrong instead of only which check (some only fail on a loaded machine).
 */
export const failures = (report: AuditReport): { id: CheckId; errors: string[] }[] =>
  report.checks
    .filter((check) => check.status === 'fail')
    .map((check) => ({ id: check.id, errors: check.findings.filter((finding) => finding.severity === 'error').map((finding) => finding.message) }));
export const failed = (report: AuditReport): CheckId[] => {
  for (const check of report.checks) if (check.status === 'fail' && check.id === 'consent-receipts') console.error('DIAG', JSON.stringify(check));
  return report.checks.filter((check) => check.status === 'fail').map((check) => check.id);
};
export const findings = (report: AuditReport, id: CheckId): Finding[] => report.checks.find((check) => check.id === id)?.findings ?? [];
export const errors = (report: AuditReport, id: CheckId): Finding[] => findings(report, id).filter((finding) => finding.severity === 'error');
export const text = (report: AuditReport): string => renderReport(report).join('\n');

/** Page script that loads Acme's (declared, analytics) tag without asking CookieConsent. */
export const loadAnalytics = (vendorOrigin: string): string =>
  `var s = document.createElement('script'); s.src = ${JSON.stringify(`${vendorOrigin}/analytics.js`)}; document.head.appendChild(s);`;
