import type { GuardManifest } from '@consent-kit/schema';
import { describe, expect, it } from 'vitest';
import { boundTo, classify, declare, expectedFor, match, type Declared } from './matching.ts';
import { SITE, testRegistry } from './testing/registry.ts';

const declared = declare(testRegistry(), `${SITE}/some/page`);

/** A hand-written manifest, for the parts of the contract the test registry does not exercise (overlapping prefixes, URL patterns). */
function withManifest(manifest: Partial<GuardManifest>): Declared {
  const empty: GuardManifest = { cookies: [], localStorage: [], sessionStorage: [], indexedDB: [], scripts: [], iframes: [], endpoints: [] };
  return { manifest: { ...empty, ...manifest }, siteOrigin: SITE, consentCategories: ['analytics'], registryIds: new Set() };
}

describe('declare', () => {
  it('takes the site origin from the URL and the categories from the consent purposes', () => {
    expect(declared.siteOrigin).toBe(SITE);
    expect(declared.consentCategories).toEqual(['analytics', 'media']);
    expect(declared.registryIds.has('cc_cookie')).toBe(true);
  });
});

describe('match: names', () => {
  it('matches a cookie by exact name before any pattern', () => {
    expect(match(declared, 'cookie', '_acme_id').entry?.id).toBe('acme_id');
    expect(match(declared, 'cookie', '_acme_id_2').entry).toBeNull();
    expect(match(declared, 'cookie', '_ACME_ID').entry).toBeNull();
  });

  it('matches a cookie by pattern against the whole name', () => {
    expect(match(declared, 'cookie', '_acme_s_42').entry?.id).toBe('acme_sessions');
    expect(match(declared, 'cookie', 'x_acme_s_42').entry).toBeNull();
  });

  it('keeps storage areas apart', () => {
    expect(match(declared, 'localStorage', 'theme').entry?.id).toBe('theme');
    expect(match(declared, 'sessionStorage', 'theme').entry).toBeNull();
    expect(match(declared, 'sessionStorage', 'needs_both').entry?.id).toBe('both');
  });

  it('treats an unusable pattern as matching nothing, like the guard', () => {
    const broken = withManifest({ cookies: [{ id: 'broken', pattern: '(', categories: [] }] });
    expect(match(broken, 'cookie', '(').entry).toBeNull();
  });
});

describe('match: URLs', () => {
  it('matches a declared script by its full path, and an endpoint or iframe by its declared prefix', () => {
    expect(match(declared, 'script', 'https://cdn.acme.example/tag.js').entry?.id).toBe('acme_script');
    expect(match(declared, 'script', 'https://cdn.acme.example/other.js').entry).toBeNull();
    expect(match(declared, 'request', 'https://collect.acme.example/v1').entry?.id).toBe('acme_collect');
    expect(match(declared, 'request', 'https://collect.acme.example/v2/event').entry).toBeNull();
    expect(match(declared, 'iframe', 'https://player.acme.example/').entry).toBeNull();
    // Third-party and undeclared: the path, not just the origin, decides.
    expect(classify(declared, 'script', 'https://cdn.acme.example/other.js', ['analytics'])).toEqual({ status: 'undeclared' });
  });

  it('keeps two declared endpoints on one origin apart', () => {
    const two = declare(
      testRegistry([{ id: 'acme_health', kind: 'endpoint', url: 'https://collect.acme.example/health', processor: 'acme', purposes: ['essential'] }]),
      SITE,
    );
    expect(classify(two, 'request', 'https://collect.acme.example/health', [])).toMatchObject({ status: 'declared', missing: [], exercised: ['acme_health'] });
    expect(classify(two, 'request', 'https://collect.acme.example/v1/event', [])).toMatchObject({ status: 'declared', missing: ['analytics'], exercised: ['acme_collect'] });
    expect(classify(two, 'request', 'https://collect.acme.example/elsewhere', [])).toEqual({ status: 'undeclared' });
  });

  it('matches by origin, ignoring query and hash', () => {
    expect(match(declared, 'script', 'https://cdn.acme.example/tag.js?v=3#x').entry?.id).toBe('acme_script');
    expect(match(declared, 'script', 'https://cdn.acme.example.evil.test/tag.js').entry).toBeNull();
    expect(match(declared, 'script', 'http://cdn.acme.example/tag.js').entry).toBeNull();
  });

  it('keeps scripts, iframes and endpoints in their own lists', () => {
    expect(match(declared, 'request', 'https://collect.acme.example/v1/event').entry?.id).toBe('acme_collect');
    expect(match(declared, 'script', 'https://collect.acme.example/v1/event').entry).toBeNull();
    expect(match(declared, 'iframe', 'https://player.acme.example/embed/42').entry?.id).toBe('acme_embed');
    expect(match(declared, 'request', 'https://player.acme.example/embed/42').entry).toBeNull();
  });

  it('resolves a site-relative prefix against the audited origin', () => {
    expect(match(declared, 'script', `${SITE}/assets/site.js`).entry?.id).toBe('site_scripts');
    expect(match(declared, 'script', `${SITE}/other/site.js`).entry).toBeNull();
    expect(match(declared, 'script', 'https://elsewhere.example/assets/site.js').entry).toBeNull();
  });

  it('prefers the longest matching prefix and reports every match as exercised', () => {
    const prefixes = withManifest({
      endpoints: [
        { id: 'whole_origin', name: 'https://api.example', categories: [] },
        { id: 'tracking', name: 'https://api.example/track/', categories: ['analytics'] },
      ],
    });
    const hit = match(prefixes, 'request', 'https://api.example/track/view');
    expect(hit.entry?.id).toBe('tracking');
    expect(hit.all.map((e) => e.id)).toEqual(['whole_origin', 'tracking']);
    expect(match(prefixes, 'request', 'https://api.example/health').entry?.id).toBe('whole_origin');
  });

  it('matches a declared path by whole segments: /collect is not /collector', () => {
    const declared = withManifest({
      endpoints: [
        { id: 'collect', name: 'https://api.example/collect', categories: [] },
        { id: 'dir', name: 'https://api.example/dir/', categories: [] },
        { id: 'origin', name: 'https://whole.example', categories: [] },
        { id: 'own', name: '/api', categories: [] },
      ],
    });
    const id = (url: string) => match(declared, 'request', url).entry?.id ?? null;
    expect(id('https://api.example/collect')).toBe('collect');
    expect(id('https://api.example/collect/x')).toBe('collect');
    expect(id('https://api.example/collect?x=1')).toBe('collect');
    expect(id('https://api.example/collector')).toBeNull();
    expect(id('https://api.example/collect-evil')).toBeNull();
    expect(id('https://api.example/dir/x')).toBe('dir');
    expect(id('https://api.example/dir')).toBeNull();
    expect(id('https://whole.example/any/path')).toBe('origin');
    expect(id(`${SITE}/api/items`)).toBe('own');
    expect(id(`${SITE}/apiary`)).toBeNull();
  });

  it('tests a pattern against origin + pathname, after the prefixes', () => {
    const patterns = withManifest({ scripts: [{ id: 'cdn', pattern: '^https://cdn\\d+\\.example/lib/', categories: [] }] });
    expect(match(patterns, 'script', 'https://cdn7.example/lib/a.js?x=1').entry?.id).toBe('cdn');
    expect(match(patterns, 'script', 'https://cdn.example/lib/a.js').entry).toBeNull();
  });
});

describe('classify', () => {
  it('ignores first-party traffic nothing declares, but not first-party cookies or keys', () => {
    expect(classify(declared, 'request', `${SITE}/styles.css`, [])).toEqual({ status: 'ignored' });
    expect(classify(declared, 'script', `${SITE}/unlisted.js`, [])).toEqual({ status: 'ignored' });
    expect(classify(declared, 'cookie', 'mystery', [])).toEqual({ status: 'undeclared' });
    expect(classify(declared, 'localStorage', 'mystery', [])).toEqual({ status: 'undeclared' });
  });

  it('calls a third-party URL nothing declares undeclared', () => {
    expect(classify(declared, 'script', 'https://tracker.example/t.js', ['analytics', 'media'])).toEqual({ status: 'undeclared' });
  });

  it('lists the categories that were not granted', () => {
    expect(classify(declared, 'cookie', '_acme_id', [])).toMatchObject({ status: 'declared', missing: ['analytics'] });
    expect(classify(declared, 'cookie', '_acme_id', ['media'])).toMatchObject({ missing: ['analytics'] });
    expect(classify(declared, 'cookie', '_acme_id', ['analytics'])).toMatchObject({ missing: [], exercised: ['acme_id'] });
    expect(classify(declared, 'cookie', 'cc_cookie', [])).toMatchObject({ status: 'declared', missing: [] });
  });

  it('needs every category of an artefact bound to several', () => {
    expect(classify(declared, 'sessionStorage', 'needs_both', ['analytics'])).toMatchObject({ missing: ['media'] });
    expect(classify(declared, 'sessionStorage', 'needs_both', ['analytics', 'media'])).toMatchObject({ missing: [] });
  });
});

describe('expectedFor / boundTo', () => {
  it('expects only artefacts that the one category is enough for', () => {
    expect(expectedFor(declared, 'analytics').map((a) => a.id).sort()).toEqual(['acme_collect', 'acme_id', 'acme_script', 'acme_sessions']);
    expect(expectedFor(declared, 'media').map((a) => a.id)).toEqual(['acme_embed']);
  });

  it('binds an artefact to each category it needs, for cleanup', () => {
    expect(boundTo(declared, 'media').map((a) => a.id).sort()).toEqual(['acme_embed', 'both']);
    expect(boundTo(declared, 'media').find((a) => a.id === 'both')).toMatchObject({ kind: 'sessionStorage', label: 'needs_both' });
  });
});
