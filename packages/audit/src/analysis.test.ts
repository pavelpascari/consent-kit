import { describe, expect, it } from 'vitest';
import { attributeDrift, coverageOf, DEFAULT_TOLERANCES, exercisedIds, guardNotInstalled, policyViolationFindings, suggestEntry, undeclared, unexercised, wrongPurpose } from './analysis.ts';
import { declare } from './matching.ts';
import { SITE, testRegistry } from './testing/registry.ts';
import type { Observation, ObservedCookie } from './types.ts';

const registry = testRegistry();
const declared = declare(registry, SITE);
const NOW = Date.UTC(2026, 0, 1);
const DAY = 86_400;

function seen(partial: Partial<Observation> & Pick<Observation, 'kind' | 'key'>): Observation {
  return { source: 'request', page: '/', phase: 'before any decision', granted: [], ...partial };
}

function cookie(name: string, attributes: Partial<ObservedCookie> = {}, partial: Partial<Observation> = {}): Observation {
  return seen({
    kind: 'cookie',
    key: name,
    source: 'cookie-jar',
    cookie: { domain: 'site.example', path: '/', expires: NOW / 1000 + 90 * DAY, sameSite: 'Lax', httpOnly: false, secure: false, firstSeen: NOW, ...attributes },
    ...partial,
  });
}

describe('wrongPurpose', () => {
  it('flags a consent-bound artefact seen without its category, once per artefact', () => {
    const findings = wrongPurpose(declared, [
      seen({ kind: 'script', key: 'https://cdn.acme.example/tag.js' }),
      seen({ kind: 'script', key: 'https://cdn.acme.example/tag.js', page: '/about' }),
      cookie('_acme_id'),
      cookie('cc_cookie'),
      seen({ kind: 'request', key: `${SITE}/styles.css` }),
    ]);
    expect(findings.map((f) => [f.code, f.artefact, f.category])).toEqual([
      ['wrong-purpose', 'acme_script', 'analytics'],
      ['wrong-purpose', 'acme_id', 'analytics'],
    ]);
    expect(findings[0]?.message).toBe(
      'script https://cdn.acme.example/tag.js (artefact "acme_script") was requested before any decision on /; it needs consent to: analytics.',
    );
    expect(findings[1]?.message).toContain('cookie "_acme_id" (artefact "acme_id") was present before any decision on /');
  });

  it('accepts the same artefact once its category is granted', () => {
    expect(wrongPurpose(declared, [cookie('_acme_id', {}, { granted: ['analytics'] })])).toEqual([]);
    expect(wrongPurpose(declared, [cookie('_acme_id', {}, { granted: ['media'] })])).toHaveLength(1);
  });

  it('leaves undeclared things and CSP-blocked attempts to others', () => {
    expect(wrongPurpose(declared, [cookie('mystery'), seen({ kind: 'script', key: 'https://cdn.acme.example/tag.js', blockedBy: 'csp' })])).toEqual([]);
  });

  it('says "written" for an intercepted write', () => {
    const [finding] = wrongPurpose(declared, [seen({ kind: 'sessionStorage', key: 'needs_both', source: 'write', granted: ['analytics'] })]);
    expect(finding?.message).toContain('sessionStorage key "needs_both" (artefact "both") was written before any decision on /; it needs consent to: media.');
  });
});

describe('undeclared', () => {
  it('reports each undeclared cookie, key and third-party URL once, with an entry to paste', () => {
    const findings = undeclared(declared, [
      cookie('_tracker', { expires: NOW / 1000 + 30 * DAY }),
      cookie('_tracker', { expires: NOW / 1000 + 30 * DAY }, { page: '/about' }),
      seen({ kind: 'localStorage', key: 'tracker seen', source: 'storage' }),
      seen({ kind: 'script', key: 'https://tracker.example/t.js', phase: 'after accepting all', granted: ['analytics', 'media'] }),
      seen({ kind: 'request', key: `${SITE}/api/data` }),
      cookie('cc_cookie'),
    ]);
    expect(findings.map((f) => [f.kind, f.key])).toEqual([
      ['cookie', '_tracker'],
      ['localStorage', 'tracker seen'],
      ['script', 'https://tracker.example/t.js'],
    ]);
    expect(findings[2]?.message).toBe(
      'script https://tracker.example/t.js is not declared in the registry; it was requested after accepting all on /. ' +
        'Remove it, or add to privacy.registry.yaml:\n- id: tracker-example-t-js\n  kind: script\n  src: "https://tracker.example/t.js"\n  processor: TODO\n  purposes: [TODO]',
    );
  });

  it('still reports a tag the CSP blocked', () => {
    const [finding] = undeclared(declared, [seen({ kind: 'script', key: 'https://tracker.example/t.js', blockedBy: 'csp' })]);
    expect(finding?.message).toContain('was attempted (and blocked by the Content-Security-Policy) before any decision on /');
  });
});

describe('suggestEntry', () => {
  it('writes a cookie entry with the observed duration and SameSite', () => {
    expect(suggestEntry(cookie('_ga', { expires: NOW / 1000 + 400 * DAY, sameSite: 'None' }), SITE)).toBe(
      ['- id: ga', '  kind: cookie', '  name: "_ga"', '  duration: 400d', '  sameSite: None', '  purposes: [TODO]'].join('\n'),
    );
    expect(suggestEntry(cookie('sid', { expires: -1 }), SITE)).toContain('  duration: session');
  });

  it('adds the domain and a processor for a cookie on another host', () => {
    const entry = suggestEntry(cookie('vid', { domain: '.vendor.example' }), SITE);
    expect(entry).toContain('  domain: vendor.example\n  processor: TODO');
  });

  it('declares an iframe by origin, a pixel for an image, an endpoint otherwise', () => {
    expect(suggestEntry(seen({ kind: 'iframe', key: 'https://player.example/embed/42' }), SITE)).toContain('  kind: iframe\n  src: "https://player.example"');
    expect(suggestEntry(seen({ kind: 'request', key: 'https://px.example/p.gif', resourceType: 'image' }), SITE)).toContain('  kind: pixel\n  url: "https://px.example/p.gif"');
    expect(suggestEntry(seen({ kind: 'request', key: 'https://api.example/v1', resourceType: 'fetch' }), SITE)).toContain('  kind: endpoint\n  url: "https://api.example/v1"');
    expect(suggestEntry(seen({ kind: 'request', key: 'https://fonts.example/css/brand.css', resourceType: 'stylesheet' }), SITE)).toBe(
      ['- id: fonts-example-css-brand-css', '  kind: stylesheet', '  src: "https://fonts.example/css/brand.css"', '  processor: TODO', '  purposes: [TODO]'].join('\n'),
    );
    expect(suggestEntry(seen({ kind: 'request', key: 'https://fonts.example/brand.woff2', resourceType: 'font' }), SITE)).toContain('  kind: font\n  src: "https://fonts.example/brand.woff2"');
    expect(suggestEntry(seen({ kind: 'request', key: 'https://media.example/intro.mp4', resourceType: 'media' }), SITE)).toContain('  kind: media\n  src: "https://media.example/intro.mp4"');
  });

  it('writes a storage entry with a valid id even for an awkward key', () => {
    expect(suggestEntry(seen({ kind: 'sessionStorage', key: '42:state', source: 'storage' }), SITE)).toBe(
      ['- id: x-42-state', '  kind: storage', '  area: session', '  key: "42:state"', '  purposes: [TODO]'].join('\n'),
    );
  });
});

describe('attributeDrift', () => {
  const drift = (observation: Observation) => attributeDrift(registry, declared, [observation]).map((f) => f.message);

  it('accepts a cookie that matches its declaration', () => {
    expect(drift(cookie('_acme_id'))).toEqual([]);
    expect(drift(cookie('_acme_s_1', { expires: -1 }))).toEqual([]);
    expect(drift(cookie('_acme_id', { domain: '.site.example' }))).toEqual([]);
  });

  it('flags a lifetime outside the tolerance, in both directions', () => {
    expect(drift(cookie('_acme_id', { expires: NOW / 1000 + 365 * DAY }))).toEqual([
      'cookie "_acme_id" (artefact "acme_id"): it expires in 365 days, longer than the declared 90 days. Seen before any decision on /.',
    ]);
    expect(drift(cookie('_acme_id', { expires: NOW / 1000 + 7 * DAY }))[0]).toContain('it expires in 7 days, shorter than the declared 90 days');
  });

  it('allows 1% of the declared duration, and at least an hour', () => {
    // 90 days declared: 1% is 21.6 hours.
    expect(drift(cookie('_acme_id', { expires: NOW / 1000 + 90 * DAY + 21 * 3600 }))).toEqual([]);
    expect(drift(cookie('_acme_id', { expires: NOW / 1000 + 90 * DAY + 22 * 3600 }))).toHaveLength(1);
    expect(attributeDrift(registry, declared, [cookie('_acme_id', { expires: NOW / 1000 + 100 * DAY })], { ...DEFAULT_TOLERANCES, expiry: 0.2 })).toEqual([]);
  });

  it('measures the lifetime from when the cookie was first seen', () => {
    expect(drift(cookie('_acme_id', { firstSeen: NOW + 30 * DAY * 1000, expires: NOW / 1000 + 120 * DAY }))).toEqual([]);
  });

  it('flags session against persistent, both ways', () => {
    expect(drift(cookie('_acme_id', { expires: -1 }))[0]).toContain('it is declared to last 90 days but is a session cookie');
    expect(drift(cookie('_acme_s_1'))[0]).toContain('it is declared as a session cookie but expires in 90 days');
  });

  it('compares a declaration above the browser cap against 400 days', () => {
    const longRegistry = testRegistry([{ id: 'long', kind: 'cookie', name: 'long', duration: '730d', purposes: ['essential'] }]);
    const result = attributeDrift(longRegistry, declare(longRegistry, SITE), [cookie('long', { expires: NOW / 1000 + 400 * DAY })]);
    expect(result).toEqual([]);
  });

  it('flags domain and SameSite drift', () => {
    expect(drift(cookie('_acme_id', { domain: '.vendor.example' }))[0]).toContain(
      'its domain is ".vendor.example", but no domain is declared, which means the site\'s host "site.example"',
    );
    expect(drift(cookie('_acme_id', { sameSite: 'None' }))[0]).toContain('its SameSite is None, but Lax is declared');
    // No SameSite declared: not compared.
    expect(drift(cookie('_acme_s_1', { expires: -1, sameSite: 'None' }))).toEqual([]);
  });

  it('reports each drifting attribute of a cookie once', () => {
    const twice = [cookie('_acme_id', { sameSite: 'None', expires: -1 }), cookie('_acme_id', { sameSite: 'None', expires: -1 }, { page: '/about' })];
    expect(attributeDrift(registry, declared, twice).map((f) => f.key)).toEqual(['_acme_id duration', '_acme_id sameSite']);
  });

  it('says nothing about undeclared cookies', () => {
    expect(drift(cookie('mystery', { expires: -1 }))).toEqual([]);
  });
});

describe('unexercised / coverage', () => {
  const all = [
    cookie('cc_cookie', { expires: NOW / 1000 + 182 * DAY }),
    seen({ kind: 'localStorage', key: 'theme', source: 'write' }),
    seen({ kind: 'script', key: `${SITE}/assets/site.js` }),
    seen({ kind: 'script', key: 'https://cdn.acme.example/tag.js', granted: ['analytics'] }),
    cookie('_acme_id', {}, { granted: ['analytics'] }),
  ];

  it('collects the ids that were observed; a CSP-blocked request exercises nothing', () => {
    expect([...exercisedIds(declared, all)].sort()).toEqual(['acme_id', 'acme_script', 'cc_cookie', 'site_scripts', 'theme']);
    expect(exercisedIds(declared, [seen({ kind: 'iframe', key: 'https://player.acme.example/embed', blockedBy: 'csp' })]).size).toBe(0);
  });

  it('warns about declared artefacts never observed, and fails on them with strict', () => {
    const lenient = unexercised(declared, exercisedIds(declared, all), false);
    expect(lenient.map((f) => f.artefact).sort()).toEqual(['acme_collect', 'acme_embed', 'acme_sessions', 'both']);
    expect(lenient.every((f) => f.severity === 'warning')).toBe(true);
    expect(lenient.find((f) => f.artefact === 'acme_sessions')?.message).toContain('cookie "/^_acme_s_/" (artefact "acme_sessions") is declared but was never observed');
    expect(unexercised(declared, exercisedIds(declared, all), true).every((f) => f.severity === 'error')).toBe(true);
  });

  it('does not ask for the consent cookie the compiler adds on its own', () => {
    const bare = testRegistry().artefacts.filter((a) => a.id !== 'cc_cookie');
    const registryWithout = { ...testRegistry(), artefacts: bare };
    const result = unexercised(declare(registryWithout, SITE), new Set(bare.map((a) => a.id)), true);
    expect(result).toEqual([]);
  });

  it('sorts every observation into the four classes of the coverage report', () => {
    const coverage = coverageOf(
      registry,
      declared,
      [...all, cookie('_tracker'), seen({ kind: 'iframe', key: 'https://player.acme.example/embed' }), cookie('_acme_id', { sameSite: 'Strict' }, { granted: ['analytics'] })],
      { strict: false, tolerances: DEFAULT_TOLERANCES },
    );
    expect(coverage.exercised).toEqual(['acme_embed', 'acme_id', 'acme_script', 'cc_cookie', 'site_scripts', 'theme']);
    expect(coverage.unexercised.sort()).toEqual(['acme_collect', 'acme_sessions', 'both']);
    expect(coverage.undeclared.map((f) => f.key)).toEqual(['_tracker']);
    expect(coverage.wrongPurpose.map((f) => f.artefact)).toEqual(['acme_embed']);
    expect(coverage.attributeDrift.map((f) => f.key)).toEqual(['_acme_id sameSite']);
  });
});

describe('guardNotInstalled', () => {
  const load = (partial: Partial<Parameters<typeof guardNotInstalled>[0][number]>) => ({
    page: '/',
    phase: 'before any decision',
    present: true,
    installed: true,
    inlineScriptBlocked: false,
    ...partial,
  });

  it('is silent when the guard installed, and when the page carries no guard at all', () => {
    expect(guardNotInstalled([load({}), load({ page: '/about' })])).toEqual([]);
    // A site that does not use the guard: nothing in the HTML, nothing installed.
    expect(guardNotInstalled([load({ present: false, installed: false })])).toEqual([]);
    // Installed from a bundle (installGuard), not inline.
    expect(guardNotInstalled([load({ present: false, installed: true })])).toEqual([]);
    // Some other inline script was refused; the guard itself runs.
    expect(guardNotInstalled([load({ inlineScriptBlocked: true })])).toEqual([]);
  });

  it('fails, once per page, when the guard is in the HTML but the CSP refused to run it', () => {
    const findings = guardNotInstalled([
      load({ installed: false, inlineScriptBlocked: true }),
      load({ installed: false, inlineScriptBlocked: true, phase: 'after rejecting' }),
      load({ page: '/about', installed: false, inlineScriptBlocked: true }),
    ]);
    expect(findings.map((f) => [f.severity, f.code, f.page])).toEqual([
      ['error', 'guard-not-installed', '/'],
      ['error', 'guard-not-installed', '/about'],
    ]);
    expect(findings[0]?.message).toContain('the browser refused to run it');
    expect(findings[0]?.message).toContain('byte-for-byte');
    expect(findings[0]?.message).toContain('guard.inline.js');
    expect(findings[0]?.message).toContain('sha256');
  });

  it('also fails when the guard is in the HTML and did not install without any CSP violation', () => {
    const [finding] = guardNotInstalled([load({ installed: false })]);
    expect(finding).toMatchObject({ severity: 'error', code: 'guard-not-installed', page: '/' });
    expect(finding?.message).toContain('window.__ck_guard is not set');
    expect(finding?.message).toContain('byte-for-byte');
  });
});

describe('policyViolationFindings', () => {
  const violation = (directive: string, blocked = 'inline', page = '/') => ({ page, phase: 'before any decision', directive, blocked });

  it('reports what the page itself did that its policy refused, once per page and kind', () => {
    const findings = policyViolationFindings(
      [violation('style-src-attr'), violation('style-src-attr'), violation('style-src-elem', 'inline', '/about'), violation('script-src', 'eval'), violation('img-src', 'data')],
      [],
    );
    expect(findings.map((finding) => [finding.code, finding.page, finding.key])).toEqual([
      ['csp-violation', '/', 'img-src data'],
      ['csp-violation', '/', 'script-src eval'],
      ['csp-violation', '/', 'style-src-attr inline'],
      ['csp-violation', '/about', 'style-src-elem inline'],
    ]);
    expect(findings[2]?.message).toContain('refused a style="…" attribute (style-src-attr)');
    expect(findings[2]?.message).toContain('csp.allow');
    expect(findings[1]?.message).toContain('eval()');
  });

  it('leaves a refused inline guard to the guard check', () => {
    const guard = [{ page: '/', phase: 'before any decision', present: true, installed: false, inlineScriptBlocked: true }];
    expect(policyViolationFindings([violation('script-src-elem')], guard)).toEqual([]);
    expect(policyViolationFindings([violation('script-src-elem'), violation('style-src-elem')], guard).map((finding) => finding.key)).toEqual(['style-src-elem inline']);
    expect(policyViolationFindings([violation('script-src-elem')], [{ ...guard[0]!, installed: true }])).toHaveLength(1);
  });
});
