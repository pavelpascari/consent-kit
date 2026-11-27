import type { Registry } from '@consent-kit/schema';
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, describeCspDeviations } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

const HASH = 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=';
const with_ = (edit: (registry: Registry) => void): Registry => {
  const registry = fixtureRegistry();
  edit(registry);
  return registry;
};

describe('contentSecurityPolicy: the strict default', () => {
  it("starts from default-src 'none' and spells out every fetch directive from the registry", () => {
    const csp = contentSecurityPolicy(fixtureRegistry());
    expect(csp.directives).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'self'", 'https://plausible.io'],
      'style-src': ["'self'"],
      'font-src': ["'self'"],
      'img-src': ["'self'", 'https://px.acme-ads.example'],
      'connect-src': ["'self'", 'https://plausible.io'],
      'frame-src': ["'self'", 'https://maps.example.org'],
      'media-src': ["'self'"],
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
      'upgrade-insecure-requests': [],
    });
    expect(csp.header).toBe(
      "default-src 'none'; script-src 'self' https://plausible.io; style-src 'self'; font-src 'self'; " +
        "img-src 'self' https://px.acme-ads.example; connect-src 'self' https://plausible.io; frame-src 'self' https://maps.example.org; " +
        "media-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; " +
        "frame-ancestors 'none'; upgrade-insecure-requests",
    );
    expect(csp).toMatchObject({ level: 'strict', deviations: [], headerName: 'Content-Security-Policy' });
  });

  it('never contains an unsafe keyword, a wildcard, data: or blob:', () => {
    const { header } = contentSecurityPolicy(fixtureRegistry(), { inlineScriptHashes: [HASH], noncePlaceholder: '{{NONCE}}' });
    expect(header).not.toMatch(/unsafe-|\*|data:|blob:/);
  });

  it('admits declared stylesheets, fonts and media by origin', () => {
    const csp = contentSecurityPolicy(
      with_((r) =>
        r.artefacts.push(
          { id: 'css', kind: 'stylesheet', src: 'https://fonts.example/css/brand.css', purposes: ['essential'], processor: 'plausible' },
          { id: 'font', kind: 'font', src: 'https://static.fonts.example/brand.woff2', purposes: ['essential'], processor: 'plausible' },
          { id: 'film', kind: 'media', src: 'https://media.example/intro.mp4', purposes: ['essential'], processor: 'plausible' },
          { id: 'own_font', kind: 'font', src: '/fonts/own.woff2', purposes: ['essential'] },
        ),
      ),
    );
    expect(csp.directives['style-src']).toEqual(["'self'", 'https://fonts.example']);
    expect(csp.directives['font-src']).toEqual(["'self'", 'https://static.fonts.example']);
    expect(csp.directives['media-src']).toEqual(["'self'", 'https://media.example']);
    expect(csp.level).toBe('strict');
  });

  it('de-duplicates and sorts origins regardless of declaration order', () => {
    const registry = with_((r) =>
      r.artefacts.push(
        { id: 'z', kind: 'script', src: 'https://zeta.example/a.js', purposes: ['analytics'] },
        { id: 'a', kind: 'script', src: '//alpha.example:8443/a.js', purposes: ['analytics'] },
        { id: 'p2', kind: 'script', src: 'https://plausible.io/js/other.js', purposes: ['analytics'] },
      ),
    );
    const expected = ["'self'", 'https://alpha.example:8443', 'https://plausible.io', 'https://zeta.example'];
    expect(contentSecurityPolicy(registry).directives['script-src']).toEqual(expected);
    registry.artefacts.reverse();
    expect(contentSecurityPolicy(registry).directives['script-src']).toEqual(expected);
  });

  it('allows inline scripts by nonce or hash in script-src only, and inline styles by hash in style-src only', () => {
    const csp = contentSecurityPolicy(fixtureRegistry(), { noncePlaceholder: '{{CSP_NONCE}}', inlineScriptHashes: [HASH], inlineStyleHashes: [HASH] });
    expect(csp.directives['script-src']).toEqual(["'self'", "'nonce-{{CSP_NONCE}}'", `'sha256-${HASH}'`, 'https://plausible.io']);
    expect(csp.directives['style-src']).toEqual(["'self'", `'sha256-${HASH}'`]);
    expect(csp.directives['frame-src']?.join(' ')).not.toMatch(/nonce|sha256/);
    expect(csp.level).toBe('strict');
  });

  it('rejects placeholders, hashes and URLs that could inject into the header', () => {
    expect(() => contentSecurityPolicy(fixtureRegistry(), { noncePlaceholder: "x'; script-src *" })).toThrow(/placeholder/);
    expect(() => contentSecurityPolicy(fixtureRegistry(), { inlineScriptHashes: ["x' 'unsafe-inline"] })).toThrow(/script hash/);
    expect(() => contentSecurityPolicy(fixtureRegistry(), { inlineStyleHashes: ['short'] })).toThrow(/style hash/);
    expect(() => contentSecurityPolicy(with_((r) => r.artefacts.push({ id: 'bad', kind: 'pixel', url: 'data:image/gif;base64,AAAA', purposes: ['marketing'] })))).toThrow(/no network origin/);
    expect(() => contentSecurityPolicy(with_((r) => (r.csp = { allow: [{ directive: 'img-src', sources: ['data:; script-src *'], reason: 'x' }] })))).toThrow(/source/);
    expect(() => contentSecurityPolicy(with_((r) => (r.csp = { allow: [{ directive: 'sandbox', sources: ['allow-scripts'], reason: 'x' }] })))).toThrow(/not a directive/);
    expect(() => contentSecurityPolicy(with_((r) => (r.csp = { reportUri: '/r; script-src *' })))).toThrow(/reportUri/);
  });

  it("is 'self' everywhere for a registry without third-party artefacts", () => {
    const { directives } = contentSecurityPolicy({ ...fixtureRegistry(), artefacts: [] });
    for (const directive of ['script-src', 'style-src', 'font-src', 'img-src', 'connect-src', 'frame-src', 'media-src', 'worker-src', 'manifest-src'] as const) {
      expect(directives[directive], directive).toEqual(["'self'"]);
    }
  });

  it('offers the policy for a meta element, without the directives a meta element cannot carry', () => {
    const csp = contentSecurityPolicy(with_((r) => (r.csp = { reportUri: '/csp-reports' })));
    expect(csp.header).toContain("frame-ancestors 'none'");
    expect(csp.header).toMatch(/; report-uri \/csp-reports$/);
    expect(csp.meta).not.toMatch(/frame-ancestors|report-uri/);
    expect(csp.meta).toContain("default-src 'none'; script-src 'self'");
  });
});

describe('contentSecurityPolicy: deviations from strict', () => {
  it('adds the sources the registry allows, per directive, and lists each with its reason', () => {
    const csp = contentSecurityPolicy(
      with_(
        (r) =>
          (r.csp = {
            allow: [
              { directive: 'style-src', sources: ["'unsafe-inline'"], reason: 'The legacy chat widget injects inline styles.' },
              { directive: 'img-src', sources: ['data:', 'https://px.acme-ads.example'], reason: 'Inline SVG icons.' },
              { directive: 'object-src', sources: ["'self'"], reason: 'The PDF viewer.' },
              { directive: 'form-action', sources: ['https://forms.example'], reason: 'The newsletter form posts to our provider.' },
            ],
          }),
      ),
    );
    expect(csp.level).toBe('loosened');
    expect(csp.directives['style-src']).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp.directives['img-src']).toEqual(["'self'", 'https://px.acme-ads.example', 'data:']);
    expect(csp.directives['object-src']).toEqual(["'self'"]);
    expect(csp.directives['form-action']).toEqual(["'self'", 'https://forms.example']);
    expect(csp.directives['script-src']).toEqual(["'self'", 'https://plausible.io']);
    expect(csp.deviations).toEqual([
      { directive: 'style-src', kind: 'sources-added', sources: ["'unsafe-inline'"], reason: 'The legacy chat widget injects inline styles.', origin: 'registry' },
      { directive: 'img-src', kind: 'sources-added', sources: ['data:', 'https://px.acme-ads.example'], reason: 'Inline SVG icons.', origin: 'registry' },
      { directive: 'object-src', kind: 'sources-added', sources: ["'self'"], reason: 'The PDF viewer.', origin: 'registry' },
      { directive: 'form-action', kind: 'sources-added', sources: ['https://forms.example'], reason: 'The newsletter form posts to our provider.', origin: 'registry' },
    ]);
    expect(describeCspDeviations(csp.deviations)[0]).toBe("style-src also allows 'unsafe-inline': The legacy chat widget injects inline styles.");
  });

  it('leaves out upgrade-insecure-requests when the registry declares an http: URL, and says so', () => {
    const csp = contentSecurityPolicy(with_((r) => r.artefacts.push({ id: 'dev', kind: 'endpoint', url: 'http://127.0.0.1:4174/collect', purposes: ['essential'] })));
    expect(csp.directives).not.toHaveProperty('upgrade-insecure-requests');
    expect(csp.header).not.toContain('upgrade-insecure-requests');
    expect(csp.level).toBe('loosened');
    expect(csp.deviations).toEqual([
      { directive: 'upgrade-insecure-requests', kind: 'directive-omitted', origin: 'automatic', reason: expect.stringContaining('http://127.0.0.1:4174') },
    ]);
    expect(describeCspDeviations(csp.deviations)[0]).toMatch(/^upgrade-insecure-requests is left out \(automatic\): The registry declares http: URLs/);
  });

  it('leaves it out when the registry says so', () => {
    const csp = contentSecurityPolicy(with_((r) => (r.csp = { upgradeInsecureRequests: false })));
    expect(csp.header).not.toContain('upgrade-insecure-requests');
    expect(csp.deviations).toMatchObject([{ directive: 'upgrade-insecure-requests', kind: 'directive-omitted', origin: 'registry' }]);
  });

  it('switches to the report-only header, with report-uri, report-to and the Reporting-Endpoints value', () => {
    const csp = contentSecurityPolicy(with_((r) => (r.csp = { reportOnly: true, reportUri: 'https://plausible.io/api/event/csp', reportTo: 'csp' })));
    expect(csp.headerName).toBe('Content-Security-Policy-Report-Only');
    expect(csp.header).toMatch(/; upgrade-insecure-requests; report-uri https:\/\/plausible\.io\/api\/event\/csp; report-to csp$/);
    expect(csp.reportingEndpoints).toBe('csp="https://plausible.io/api/event/csp"');
    expect(csp.meta).toBeNull();
    expect(csp.deviations).toMatchObject([{ directive: 'policy', kind: 'report-only', origin: 'registry' }]);
    expect(describeCspDeviations(csp.deviations)[0]).toMatch(/^the policy is report-only and blocks nothing:/);
  });

  it('reporting alone is not a deviation', () => {
    const csp = contentSecurityPolicy(with_((r) => (r.csp = { reportUri: '/csp-reports' })));
    expect(csp).toMatchObject({ level: 'strict', headerName: 'Content-Security-Policy' });
    expect(csp.reportingEndpoints).toBeUndefined();
  });
});
