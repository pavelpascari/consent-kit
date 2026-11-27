import { describe, expect, it } from 'vitest';
import type { GuardEntry, GuardManifest } from '@consent-kit/schema';
import { consentScriptTag, cookieConsentConfig, guardManifest } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

describe('guardManifest', () => {
  const manifest: GuardManifest = guardManifest(fixtureRegistry());

  it('lists cookies by name or pattern with their consent categories, sorted by id', () => {
    expect(manifest.cookies).toEqual([
      { id: 'ads-cookie', name: '_ads', categories: ['marketing'], service: 'acme-ads' },
      { id: 'cc_cookie', name: 'cc_cookie', categories: [] },
      { id: 'session-cookie', name: 'sid', categories: [] },
      { id: 'shared-cookie', name: '_shared', categories: ['analytics', 'marketing'], service: 'acme-ads' },
      { id: 'stats-cookie', pattern: '^_stats_', categories: ['analytics'], service: 'plausible' },
    ]);
  });

  it('requires all consent purposes of an artefact and ignores its non-consent ones', () => {
    const shared = manifest.cookies.find((c) => c.id === 'shared-cookie')!;
    expect(shared.categories).toEqual(['analytics', 'marketing']);
  });

  it('splits storage artefacts by area', () => {
    expect(manifest.localStorage).toEqual([{ id: 'theme-key', name: 'theme', categories: [] }]);
    expect(manifest.sessionStorage).toEqual([{ id: 'stats-cache', pattern: '^stats:', categories: ['analytics'], service: 'plausible' }]);
    expect(manifest.indexedDB).toEqual([{ id: 'offline-db', name: 'offline', categories: [] }]);
  });

  it('keeps the full path of a script and the declared prefix of an iframe, without query or hash', () => {
    expect(manifest.scripts).toEqual([
      { id: 'app-script', name: '/js/app.js', categories: [] },
      { id: 'plausible-script', name: 'https://plausible.io/js/script.js', categories: ['analytics'], service: 'plausible' },
    ]);
    expect(manifest.iframes).toEqual([
      { id: 'map-embed', name: 'https://maps.example.org/embed/v1', categories: ['marketing'], service: 'acme-ads' },
    ]);
  });

  it('lists endpoint and pixel artefacts as endpoints, by origin + path prefix or site-relative prefix', () => {
    expect(manifest.endpoints).toEqual([
      { id: 'ads-pixel', name: 'https://px.acme-ads.example/p.gif', categories: ['marketing'], service: 'acme-ads' },
      { id: 'api', name: '/api', categories: [] },
      { id: 'stats-endpoint', name: 'https://plausible.io/api/event', categories: ['analytics'], service: 'plausible' },
    ]);
  });

  it('lists declared stylesheets, fonts and media with the endpoints, never gated', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      { id: 'brand-css', kind: 'stylesheet', src: 'https://fonts.example/css/brand.css?v=3', purposes: ['essential'], processor: 'plausible' },
      { id: 'brand-font', kind: 'font', src: 'https://static.fonts.example', purposes: ['essential'], processor: 'plausible' },
      { id: 'intro-film', kind: 'media', src: '/media/intro.mp4', purposes: ['essential'] },
    );
    const compiled = guardManifest(registry);
    expect(compiled.endpoints.filter((entry) => ['brand-css', 'brand-font', 'intro-film'].includes(entry.id))).toEqual([
      { id: 'brand-css', name: 'https://fonts.example/css/brand.css', categories: [] },
      { id: 'brand-font', name: 'https://static.fonts.example', categories: [] },
      { id: 'intro-film', name: '/media/intro.mp4', categories: [] },
    ]);
    expect(compiled.scripts.map((entry) => entry.id)).toEqual(manifest.scripts.map((entry) => entry.id));
  });

  it('keeps two endpoints on one origin apart, each with its own consent requirement', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      { id: 'vendor-health', kind: 'endpoint', url: 'https://plausible.io/api/health', purposes: ['essential'], processor: 'plausible' },
      { id: 'vendor-ads', kind: 'endpoint', url: 'https://plausible.io/ads/', purposes: ['marketing'], processor: 'plausible' },
    );
    expect(guardManifest(registry).endpoints.filter((e) => e.name?.startsWith('https://plausible.io'))).toEqual([
      { id: 'stats-endpoint', name: 'https://plausible.io/api/event', categories: ['analytics'], service: 'plausible' },
      { id: 'vendor-ads', name: 'https://plausible.io/ads/', categories: ['marketing'], service: 'plausible' },
      { id: 'vendor-health', name: 'https://plausible.io/api/health', categories: [] },
    ]);
  });

  it('normalises declared URLs: a bare origin stays a bare origin, query and hash are dropped, // means https', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      { id: 'u-bare', kind: 'iframe', src: 'https://Embed.Example', purposes: ['essential'] },
      { id: 'u-slash', kind: 'iframe', src: 'https://embed.example/', purposes: ['essential'] },
      { id: 'u-port', kind: 'iframe', src: 'http://127.0.0.1:4174/embed', purposes: ['essential'] },
      { id: 'u-query', kind: 'endpoint', url: 'https://api.example/v1/collect?key=abc#frag', purposes: ['essential'] },
      { id: 'u-relative', kind: 'endpoint', url: '/api/v2/?debug=1#x', purposes: ['essential'] },
      { id: 'u-scheme', kind: 'script', src: '//cdn.example/lib/a.js?v=3', purposes: ['essential'] },
      { id: 'u-dir', kind: 'script', src: '/assets/', purposes: ['essential'] },
    );
    const compiled = guardManifest(registry);
    const name = (id: string) => [...compiled.scripts, ...compiled.iframes, ...compiled.endpoints].find((e) => e.id === id)?.name;
    expect(name('u-bare')).toBe('https://embed.example');
    expect(name('u-slash')).toBe('https://embed.example');
    expect(name('u-port')).toBe('http://127.0.0.1:4174/embed');
    expect(name('u-query')).toBe('https://api.example/v1/collect');
    expect(name('u-relative')).toBe('/api/v2/');
    expect(name('u-scheme')).toBe('https://cdn.example/lib/a.js');
    expect(name('u-dir')).toBe('/assets/');
  });

  it('rejects URLs without a network origin', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'bad', kind: 'script', src: 'data:text/javascript,alert(1)', purposes: ['essential'] });
    expect(() => guardManifest(registry)).toThrow(/no network origin/);
  });

  it('requires the processor as service only when consent is required and a processor is declared', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      // A processor, but no consent purpose: always allowed, so no service.
      { id: 'cdn-script', kind: 'script', src: 'https://cdn.example/x.js', purposes: ['essential'], processor: 'acme-ads' },
      // A consent purpose, but no processor: the category alone decides.
      { id: 'own-stats', kind: 'cookie', name: '_own', duration: '1d', purposes: ['analytics'] },
    );
    const compiled = guardManifest(registry);
    expect(compiled.scripts.find((s) => s.id === 'cdn-script')).toEqual({ id: 'cdn-script', name: 'https://cdn.example/x.js', categories: [] });
    expect(compiled.cookies.find((c) => c.id === 'own-stats')).toEqual({ id: 'own-stats', name: '_own', categories: ['analytics'] });
  });

  it('references only (category, service) pairs that the CookieConsent config defines, under the same key', () => {
    const registry = fixtureRegistry();
    const config = cookieConsentConfig(registry, { revision: 1 });
    const entries = Object.values(manifest).flat() as GuardEntry[];
    const referenced = new Set<string>();
    for (const entry of entries) {
      if (entry.service === undefined) continue;
      expect(entry.categories.length).toBeGreaterThan(0);
      for (const category of entry.categories) {
        expect(Object.keys(config.categories[category]?.services ?? {}), `${entry.id}: ${category}/${entry.service}`).toContain(entry.service);
        referenced.add(`${category}/${entry.service}`);
      }
    }
    // And the other way round: no toggle in the banner that gates nothing in the manifest.
    const defined = Object.entries(config.categories).flatMap(([category, c]) =>
      Object.keys(c.services ?? {}).map((service) => `${category}/${service}`),
    );
    expect([...referenced].sort()).toEqual(defined.sort());
    expect(defined).toEqual(['analytics/acme-ads', 'analytics/plausible', 'marketing/acme-ads']);
    // The script tag carries the same key.
    expect(consentScriptTag(registry, 'plausible-script')).toContain('data-category="analytics" data-service="plausible"');
    expect(manifest.scripts.find((s) => s.id === 'plausible-script')?.service).toBe('plausible');
  });

  it('keeps the registry declaration of cc_cookie instead of adding the built-in one', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'consent-cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', purposes: ['essential'] });
    const cookies = guardManifest(registry).cookies.filter((c) => c.name === 'cc_cookie');
    expect(cookies).toEqual([{ id: 'consent-cookie', name: 'cc_cookie', categories: [] }]);
  });

  it('is independent of artefact order', () => {
    const registry = fixtureRegistry();
    registry.artefacts.reverse();
    expect(guardManifest(registry)).toEqual(manifest);
  });

  it('locates declared URLs by parsing: a protocol-relative URL is third-party, a disguised one is refused', () => {
    const scripts = (src: string) => {
      const registry = fixtureRegistry();
      registry.artefacts = [{ id: 'x', kind: 'script', src, purposes: ['essential'] }];
      return guardManifest(registry).scripts.map((entry) => entry.name);
    };
    expect(scripts('//cdn.example/app.js')).toEqual(['https://cdn.example/app.js']);
    expect(scripts('/js/app.js?v=2')).toEqual(['/js/app.js']);
    for (const src of ['/\\evil.example/x.js', '\\/evil.example/x.js', '/\t/evil.example/x.js', ' https://evil.example/x.js']) {
      expect(() => scripts(src), JSON.stringify(src)).toThrow(/is not a valid URL/);
    }
  });
});
