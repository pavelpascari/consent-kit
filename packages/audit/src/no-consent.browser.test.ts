/**
 * End-to-end: a site where no purpose asks for consent. It must have no banner, so the
 * checks that drive one have nothing to do; a banner that appears anyway is the failure.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseRegistry } from '@consent-kit/presets';
import { afterEach, describe, expect, it } from 'vitest';
import { runAudit } from './audit.ts';
import { findings, failed, failures, text, TIMEOUT, useBrowser } from './testing/harness.ts';

useBrowser();

const REGISTRY = `
version: 1
controller:
  name: No Consent Example
  contact: privacy@no-consent.example
  address: Example Street 1, 00000 Exampletown
  dpo: false
  supervisoryAuthority: { name: Example Authority, url: https://dpa.example }
locales: [en]
defaultLocale: en
purposes:
  - id: essential
    version: 1
    basis: legitimate_interest
    title: { en: Essential }
    description: { en: Remembers your colour theme. }
    dataCategories: [display_preferences]
    retention: 30d
    legitimateInterest: { en: Showing the site in the theme you picked. }
    automatedDecisionMaking: false
    dataSubjects: [visitors]
    processors: []
processors: []
artefacts:
  - id: theme
    kind: storage
    area: local
    key: theme
    purposes: [essential]
    description: { en: Remembers the theme. }
collectionPoints: []
dataCategories:
  display_preferences: { title: { en: Display preferences } }
dataSubjectCategories:
  visitors: { title: { en: Visitors } }
securityMeasures: { en: Static site. }
`;

const page = (body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title><script src="/site.js"></script></head><body>${body}<footer>Footer</footer></body></html>`;

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

async function serve(body: string): Promise<string> {
  server = createServer((request, response) => {
    if (request.url === '/site.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end("localStorage.setItem('theme', 'dark');");
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' }).end(page(body));
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/`;
}

function registry() {
  const parsed = parseRegistry(REGISTRY);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.registry;
}

describe('a registry with no consent purpose', () => {
  it('passes without a banner, and says why the banner checks had nothing to do', async () => {
    const report = await runAudit({ url: await serve('<main>Hello</main>'), registry: registry(), pages: ['/'] });
    expect(failures(report)).toEqual([]);
    for (const id of ['reject-means-reject', 'banner-ux'] as const) {
      const check = report.checks.find((c) => c.id === id);
      expect(check?.status).toBe('pass');
      expect(check?.note).toBe('no purpose asks for consent');
    }
    expect(findings(report, 'undeclared-drift')).toEqual([]);
    expect(text(report)).toContain('PASS  2. Reject means reject (no purpose asks for consent)');
  }, TIMEOUT);

  it('fails banner UX when a consent banner appears anyway', async () => {
    const banner = '<div id="cc-main"><div class="cm" style="display:block">We use cookies <button data-role="all">Accept</button></div></div>';
    const report = await runAudit({ url: await serve(banner), registry: registry(), pages: ['/'] });
    expect(failed(report)).toEqual(['banner-ux']);
    expect(findings(report, 'banner-ux')).toMatchObject([{ severity: 'error', code: 'banner-without-consent', page: '/' }]);
  }, TIMEOUT);
});
