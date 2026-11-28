/**
 * Data subject requests on examples/static-site, in real Chromium: the audit check, its faults,
 * and a visitor submitting the generated form, answered by @consent-kit/server's handler.
 */
import { createHmac } from 'node:crypto';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAudit } from './audit.ts';
import { AUDIT_TEST_DOMAIN } from './checks.ts';
import { clickThemeToggle, TIMEOUT } from './testing/harness.ts';
import { join } from 'node:path';
import { edit, editPages, EXAMPLE_PAGES, startExample, type ExampleOptions } from './testing/example-site.ts';

const requestPage = (dir: string, change: (html: string) => string) => edit(join(dir, 'privacy-request.html'), change);

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, TIMEOUT);
afterAll(async () => {
  await browser?.close();
});

/** Runs only the subject-requests check against a (possibly broken) example. */
async function check(example: ExampleOptions = {}) {
  const site = await startExample(example);
  try {
    const report = await runAudit({ url: site.url, registry: site.registry, pages: EXAMPLE_PAGES, browser, exercise: clickThemeToggle, checks: ['subject-requests'] });
    const result = report.checks.find((entry) => entry.id === 'subject-requests');
    return { result, requests: [...site.requests], emails: [...site.emails], vendorHits: [...site.vendorHits] };
  } finally {
    await site.close();
  }
}

describe('the subject-requests check', () => {
  it('passes on the example: the form is one link away, posts same-origin, and a test submission gets the 303', async () => {
    const { result, requests, emails, vendorHits } = await check();
    expect(result?.findings).toEqual([]);
    expect(result?.status).toBe('pass');
    // The real handler received it: stored, and the controller was emailed. Nobody else heard of it.
    expect(requests.map((request) => request.email)).toEqual([expect.stringMatching(new RegExp(`^audit-[0-9a-z]+@${AUDIT_TEST_DOMAIN.replace('.', '\\.')}$`))]);
    expect(emails.map((email) => email.to)).toEqual(['privacy@static-site.example']);
    expect(vendorHits).toEqual([]);
  }, TIMEOUT);

  it('fails when no page links to the form', async () => {
    const { result } = await check({ breakSite: (dir) => editPages(dir, (html) => html.replace('<a href="/privacy-request.html">Privacy request</a>', '')) });
    expect(result?.status).toBe('fail');
    expect(result?.findings.map((finding) => finding.code)).toEqual(['subject-request-form-missing']);
  }, TIMEOUT);

  it('fails when the form posts to another origin', async () => {
    const { result, requests } = await check({
      breakSite: (dir, vendorOrigin) => requestPage(dir, (html) => html.replace('action="/privacy/requests"', `action="${vendorOrigin}/privacy/requests"`)),
    });
    expect(result?.findings.map((finding) => finding.code)).toEqual(['subject-request-form-foreign']);
    expect(requests).toEqual([]);
  }, TIMEOUT);

  it('fails when the endpoint does not accept the submission', async () => {
    // A type the registry does not offer: the handler answers 400.
    const { result, requests } = await check({ breakSite: (dir) => requestPage(dir, (html) => html.replace('value="access"', 'value="rectification"')) });
    expect(requests).toEqual([]);
    expect(result?.findings.map((finding) => finding.code)).toEqual(['subject-request-not-accepted']);
  }, TIMEOUT);

  it('has nothing to do without the section', async () => {
    const { result } = await check({ editRegistry: (yaml) => yaml.replace(/\nsubjectRequests:\n(?: {2}.*\n)+/, '\n') });
    expect(result).toMatchObject({ status: 'pass', findings: [], note: 'the registry declares no subject requests' });
  }, TIMEOUT);
});

describe('a visitor sending the generated form', () => {
  it('is answered 303 to the received page, and the request carries the hash of the browser\'s consent id', async () => {
    const site = await startExample();
    const context = await browser.newContext();
    // CookieConsent hides from automated browsers (hideFromBots); a visitor's browser is not one.
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
    try {
      const page = await context.newPage();
      await page.goto(`${site.url}/`);
      await page.click('#cc-main .cm [data-role="all"]');
      await page.click('a[href="/privacy-request.html"]');
      await page.fill('input[name="email"]', 'ada@example.org');
      await page.check('input[name="type"][value="erasure"]');
      await page.fill('textarea[name="details"]', 'Please erase what you hold about me.');
      const posted = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/privacy/requests');
      await page.click('form.ck-subject-request button[type="submit"]');
      expect((await posted).status()).toBe(303);
      await page.waitForURL(/\/privacy\/requests\?request=[0-9a-f]{32}$/);
      expect(await page.textContent('h1')).toBe('Request received');

      const [request] = site.requests;
      const cookie = (await context.cookies(site.url)).find((entry) => entry.name === 'cc_cookie');
      const consentId = (JSON.parse(decodeURIComponent(cookie?.value ?? '{}')) as { consentId: string }).consentId;
      expect(request).toMatchObject({ type: 'erasure', email: 'ada@example.org', details: 'Please erase what you hold about me.', locale: 'en' });
      expect(request?.subjectHash).toBe(createHmac('sha256', 'the static-site example key, not a secret, 32+ bytes').update(consentId).digest('hex'));
      expect(new URL(page.url()).searchParams.get('request')).toBe(request?.id);
      expect(site.emails[0]).toMatchObject({ to: 'privacy@static-site.example', replyTo: 'ada@example.org' });
    } finally {
      await context.close();
      await site.close();
    }
  }, TIMEOUT);
});
