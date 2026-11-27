// @vitest-environment jsdom
import type { GuardManifest } from '@consent-kit/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installGuard, isGuardViolation } from './index.ts';
import type { GuardHandle, GuardMode, GuardObservation, GuardOptions } from './index.ts';

function manifest(overrides: Partial<GuardManifest> = {}): GuardManifest {
  return {
    cookies: [
      { id: 'consent-cookie', name: 'cc_cookie', categories: [] },
      { id: 'session', name: 'sid', categories: [] },
      { id: 'ga', pattern: '^_ga', categories: ['analytics'] },
      { id: 'ads', name: 'ad_id', categories: ['analytics', 'marketing'] },
      { id: 'plausible-cookie', name: '_pl', categories: ['analytics'], service: 'plausible' },
      { id: 'acme-cookie', name: '_acme', categories: ['analytics', 'marketing'], service: 'acme' },
    ],
    localStorage: [
      { id: 'theme', name: 'theme', categories: [] },
      { id: 'ls-analytics', name: 'visitor', categories: ['analytics'] },
    ],
    sessionStorage: [{ id: 'draft', name: 'draft', categories: [] }],
    indexedDB: [
      { id: 'offline-db', name: 'offline', categories: [] },
      { id: 'analytics-db', name: 'events', categories: ['analytics'] },
    ],
    scripts: [
      { id: 'own-scripts', name: '/', categories: [] },
      { id: 'own-tracker', name: '/tracking/', categories: ['analytics'] },
      { id: 'plausible', name: 'https://plausible.io', categories: ['analytics'] },
    ],
    iframes: [{ id: 'youtube', name: 'https://www.youtube-nocookie.com', categories: ['marketing'] }],
    endpoints: [
      { id: 'own-api', name: '/api', categories: [] },
      { id: 'plausible-events', name: 'https://plausible.io/api/', categories: ['analytics'], service: 'plausible' },
      { id: 'pixels', pattern: '^https://px\\.[a-z]+\\.example/p\\.gif$', categories: ['marketing'] },
    ],
    ...overrides,
  };
}

let handle: GuardHandle | undefined;

function install(mode: GuardMode, options: Partial<GuardOptions> = {}): GuardHandle {
  handle = installGuard({ manifest: manifest(), mode, ...options });
  return handle;
}

function consent(...categories: string[]) {
  document.cookie = `cc_cookie=${encodeURIComponent(JSON.stringify({ categories, revision: 1 }))}; path=/`;
}

/** A cc_cookie as CookieConsent writes it: accepted categories plus the accepted services of each. */
function consentWith(categories: string[], services: unknown) {
  document.cookie = `cc_cookie=${encodeURIComponent(JSON.stringify({ categories, revision: 1, services }))}; path=/`;
}

function last(h: GuardHandle): GuardObservation {
  return h.observed[h.observed.length - 1] as GuardObservation;
}

/** MutationObserver callbacks are microtasks; a macrotask later they have all run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  handle?.uninstall();
  handle = undefined;
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete (window as any).__ck_observed;
  delete (window as any).cookieStore;
  delete (window as any).indexedDB;
});

describe('mode table: document.cookie', () => {
  it('throw: an undeclared write throws with key, kind, stack and a registry entry', () => {
    install('throw');
    let error: unknown;
    try {
      document.cookie = 'tracker=1; path=/';
    } catch (e) {
      error = e;
    }
    expect(isGuardViolation(error)).toBe(true);
    if (!isGuardViolation(error)) return;
    expect(error.kind).toBe('cookie');
    expect(error.key).toBe('tracker');
    expect(error.reason).toBe('undeclared');
    expect(error.stack).toContain('guard.test.ts');
    expect(error.registryEntry).toBe(
      ['- id: tracker', '  kind: cookie', '  name: "tracker"', '  purposes: [TODO]', '  duration: TODO'].join('\n'),
    );
    expect(error.message).toContain(error.registryEntry);
    expect(document.cookie).toBe('');
    expect(last(handle!)).toMatchObject({ kind: 'cookie', key: 'tracker', artefact: null, outcome: 'thrown' });
  });

  it('throw: a declared but unconsented write throws and names the missing categories', () => {
    install('throw');
    consent('analytics');
    let error: unknown;
    try {
      document.cookie = 'ad_id=1';
    } catch (e) {
      error = e;
    }
    expect(isGuardViolation(error)).toBe(true);
    if (!isGuardViolation(error)) return;
    expect(error.reason).toBe('unconsented');
    expect(error.artefact).toBe('ads');
    expect(error.missing).toEqual(['marketing']);
    expect(error.registryEntry).toBeUndefined();
    expect(document.cookie).not.toContain('ad_id');
  });

  it('record: an undeclared write is allowed and appended to window.__ck_observed', () => {
    const h = install('record');
    document.cookie = 'tracker=1';
    expect(document.cookie).toContain('tracker=1');
    expect((window as any).__ck_observed).toBe(h.observed);
    expect(last(h)).toMatchObject({
      kind: 'cookie',
      key: 'tracker',
      artefact: null,
      reason: 'undeclared',
      outcome: 'allowed',
      mode: 'record',
    });
  });

  it('record: a declared but unconsented write is blocked silently', () => {
    const h = install('record');
    document.cookie = '_ga_ABC=1';
    expect(document.cookie).toBe('');
    expect(last(h)).toMatchObject({ key: '_ga_ABC', artefact: 'ga', reason: 'unconsented', outcome: 'blocked', missing: ['analytics'] });
  });

  it('record: allowed declared writes are recorded too, with the artefact id', () => {
    const h = install('record');
    consent('analytics');
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
    expect(h.observed.map((o) => [o.key, o.artefact, o.reason, o.outcome])).toEqual([
      ['cc_cookie', 'consent-cookie', 'ok', 'allowed'],
      ['_ga', 'ga', 'ok', 'allowed'],
    ]);
  });

  it('record: appends to an existing window.__ck_observed', () => {
    const existing: GuardObservation[] = [];
    (window as any).__ck_observed = existing;
    const h = install('record');
    document.cookie = 'sid=1';
    expect(h.observed).toBe(existing);
    expect(existing).toHaveLength(1);
  });

  it('report: an undeclared write is blocked and reported once per key', () => {
    const report = vi.fn();
    const h = install('report', { report });
    document.cookie = 'tracker=1';
    document.cookie = 'tracker=2';
    expect(document.cookie).toBe('');
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatchObject({ kind: 'cookie', key: 'tracker', reason: 'undeclared', outcome: 'blocked' });
    expect(h.observed).toHaveLength(2);
    expect((window as any).__ck_observed).toBeUndefined();
  });

  it('report: sampling drops the report but never the block', () => {
    const report = vi.fn();
    install('report', { report, sampleRate: 0 });
    document.cookie = 'tracker=1';
    expect(document.cookie).toBe('');
    expect(report).not.toHaveBeenCalled();
  });

  it('report: a declared but unconsented write is blocked and not reported', () => {
    const report = vi.fn();
    install('report', { report });
    document.cookie = '_ga=1';
    expect(document.cookie).toBe('');
    expect(report).not.toHaveBeenCalled();
  });

  it('enforce: an undeclared write is blocked and reported, ignoring sampleRate', () => {
    const report = vi.fn();
    install('enforce', { report, sampleRate: 0 });
    document.cookie = 'tracker=1';
    expect(document.cookie).toBe('');
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('enforce: a declared but unconsented write is blocked and not reported', () => {
    const report = vi.fn();
    const h = install('enforce', { report });
    document.cookie = 'ad_id=1';
    expect(document.cookie).toBe('');
    expect(report).not.toHaveBeenCalled();
    expect(last(h)).toMatchObject({ reason: 'unconsented', outcome: 'blocked', missing: ['analytics', 'marketing'] });
  });

  it('enforce: a declared write with no categories, or with all categories accepted, goes through', () => {
    install('enforce');
    document.cookie = 'sid=abc';
    expect(document.cookie).toContain('sid=abc');
    consent('analytics', 'marketing');
    document.cookie = 'ad_id=7';
    expect(document.cookie).toContain('ad_id=7');
  });
});

describe('consent lookup', () => {
  it('reads cc_cookie on every check, so a consent change applies immediately', () => {
    install('enforce');
    document.cookie = '_ga=1';
    expect(document.cookie).not.toContain('_ga');
    consent('analytics');
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
    consent();
    document.cookie = '_ga_2=1';
    expect(document.cookie).not.toContain('_ga_2');
  });

  it('fails closed on an unparseable consent cookie', () => {
    install('enforce');
    document.cookie = 'cc_cookie=%7Bnot-json';
    document.cookie = '_ga=1';
    expect(document.cookie).not.toContain('_ga');
  });

  it('fails closed when categories is not an array', () => {
    install('enforce');
    document.cookie = `cc_cookie=${encodeURIComponent(JSON.stringify({ categories: 'analytics' }))}`;
    document.cookie = '_ga=1';
    expect(document.cookie).not.toContain('_ga');
  });

  it('honours a custom consent cookie name', () => {
    install('enforce', {
      consentCookieName: 'my_consent',
      manifest: manifest({ cookies: [{ id: 'c', name: 'my_consent', categories: [] }, { id: 'ga', name: '_ga', categories: ['analytics'] }] }),
    });
    document.cookie = `my_consent=${encodeURIComponent(JSON.stringify({ categories: ['analytics'] }))}`;
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
  });

  it('uses an injected isAccepted, and treats a throwing or truthy-but-not-true one as not accepted', () => {
    const isAccepted = vi.fn((category: string) => category === 'analytics');
    install('enforce', { isAccepted });
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
    expect(isAccepted).toHaveBeenCalledWith('analytics');
    handle!.uninstall();

    install('enforce', {
      isAccepted: () => {
        throw new Error('consent store exploded');
      },
    });
    expect(() => {
      document.cookie = '_ga_x=1';
    }).not.toThrow();
    expect(document.cookie).not.toContain('_ga_x');
    handle!.uninstall();

    install('enforce', { isAccepted: (() => 'yes') as unknown as (c: string) => boolean });
    document.cookie = '_ga_y=1';
    expect(document.cookie).not.toContain('_ga_y');
  });
});

describe('services (CookieConsent per-category service toggles)', () => {
  it('allows an entry with a service only when the service is accepted in its category', () => {
    const h = install('enforce');
    consentWith(['analytics'], { analytics: ['plausible'] });
    document.cookie = '_pl=1';
    expect(document.cookie).toContain('_pl=1');
    expect(last(h)).toMatchObject({ artefact: 'plausible-cookie', reason: 'ok', outcome: 'allowed', missing: [] });
    expect(last(h)).not.toHaveProperty('missingServices');
  });

  it('blocks when the category is accepted but the service is switched off, and says which service', () => {
    const h = install('enforce');
    consentWith(['analytics'], { analytics: ['other'] });
    document.cookie = '_pl=1';
    expect(document.cookie).not.toContain('_pl');
    expect(last(h)).toMatchObject({
      artefact: 'plausible-cookie',
      reason: 'unconsented',
      outcome: 'blocked',
      missing: [],
      missingServices: [{ category: 'analytics', service: 'plausible' }],
    });
    // Entries of the same category without a service are unaffected.
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
  });

  it('requires the service in every one of the entry\'s categories', () => {
    const h = install('enforce');
    consentWith(['analytics', 'marketing'], { analytics: ['acme'], marketing: [] });
    document.cookie = '_acme=1';
    expect(document.cookie).not.toContain('_acme');
    expect(last(h)).toMatchObject({ reason: 'unconsented', missing: [], missingServices: [{ category: 'marketing', service: 'acme' }] });

    consentWith(['analytics', 'marketing'], { analytics: ['acme'], marketing: ['acme'] });
    document.cookie = '_acme=1';
    expect(document.cookie).toContain('_acme=1');
  });

  it('reports a rejected category as the missing category, not as a missing service', () => {
    const h = install('enforce');
    consentWith(['analytics'], { analytics: ['acme'], marketing: ['acme'] });
    document.cookie = '_acme=1';
    expect(document.cookie).not.toContain('_acme');
    expect(last(h)).toMatchObject({ reason: 'unconsented', missing: ['marketing'] });
    expect(last(h)).not.toHaveProperty('missingServices');
  });

  it.each([
    ['no services field', undefined],
    ['services is null', null],
    ['services is an array', ['plausible']],
    ['services is a string', 'plausible'],
    ['the category has no list', { marketing: ['plausible'] }],
    ['the category list is a string', { analytics: 'plausible' }],
    ['the category list is an object', { analytics: { plausible: true } }],
  ])('fails closed when a service is required and %s', (_label, services) => {
    install('enforce');
    consentWith(['analytics'], services);
    document.cookie = '_pl=1';
    expect(document.cookie).not.toContain('_pl');
    // ...while category-only entries still work from the same cookie.
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
  });

  it('does not mistake inherited object keys for categories or services', () => {
    install('enforce', {
      manifest: manifest({ cookies: [{ id: 'x', name: '_x', categories: ['constructor'], service: 'name' }] }),
    });
    consentWith(['constructor'], {});
    document.cookie = '_x=1';
    expect(document.cookie).not.toContain('_x');
  });

  it('throw: names the missing service and its category in the error', () => {
    install('throw');
    consentWith(['analytics'], { analytics: [] });
    let error: unknown;
    try {
      document.cookie = '_pl=1';
    } catch (e) {
      error = e;
    }
    if (!isGuardViolation(error)) throw new Error('expected a guard violation');
    expect(error.reason).toBe('unconsented');
    expect(error.missing).toEqual([]);
    expect(error.missingServices).toEqual([{ category: 'analytics', service: 'plausible' }]);
    expect(error.message).toContain('service "plausible" in category "analytics"');
  });

  it('applies to inserted scripts too', async () => {
    const h = install('enforce', {
      manifest: manifest({ scripts: [{ id: 'plausible', name: 'https://plausible.io', categories: ['analytics'], service: 'plausible' }] }),
    });
    consentWith(['analytics'], { analytics: [] });
    const script = document.createElement('script');
    script.setAttribute('src', 'https://plausible.io/js/script.js');
    document.head.appendChild(script);
    await flush();
    expect(script.isConnected).toBe(false);
    expect(last(h)).toMatchObject({
      kind: 'script',
      artefact: 'plausible',
      reason: 'unconsented',
      missingServices: [{ category: 'analytics', service: 'plausible' }],
    });
  });

  it('asks an injected isServiceAccepted(service, category), like CookieConsent.acceptedService', () => {
    const isAccepted = vi.fn(() => true);
    const isServiceAccepted = vi.fn((service: string, category: string) => service === 'acme' && category === 'analytics');
    const h = install('enforce', { isAccepted, isServiceAccepted });
    document.cookie = '_acme=1';
    expect(document.cookie).not.toContain('_acme');
    expect(isServiceAccepted.mock.calls).toEqual([['acme', 'analytics'], ['acme', 'marketing']]);
    expect(last(h)).toMatchObject({ missing: [], missingServices: [{ category: 'marketing', service: 'acme' }] });
    // Not asked for entries without a service.
    isServiceAccepted.mockClear();
    document.cookie = '_ga=1';
    expect(document.cookie).toContain('_ga=1');
    expect(isServiceAccepted).not.toHaveBeenCalled();
  });

  it('treats a throwing or truthy-but-not-true isServiceAccepted as not accepted', () => {
    install('enforce', {
      isAccepted: () => true,
      isServiceAccepted: () => {
        throw new Error('consent store exploded');
      },
    });
    expect(() => {
      document.cookie = '_pl=1';
    }).not.toThrow();
    expect(document.cookie).not.toContain('_pl');
    handle!.uninstall();

    install('enforce', { isAccepted: () => true, isServiceAccepted: (() => 1) as unknown as () => boolean });
    document.cookie = '_pl=1';
    expect(document.cookie).not.toContain('_pl');
  });

  it('with only isAccepted injected, services are still read from cc_cookie (and fail closed without it)', () => {
    install('enforce', { isAccepted: () => true });
    document.cookie = '_pl=1';
    expect(document.cookie).not.toContain('_pl');
    consentWith([], { analytics: ['plausible'] });
    document.cookie = '_pl=1';
    expect(document.cookie).toContain('_pl=1');
  });
});

describe('deletions are always allowed', () => {
  it.each([
    ['max-age=0', 'tracker=; max-age=0; path=/'],
    ['negative max-age', 'tracker=; Max-Age=-1; path=/'],
    ['past expires', 'tracker=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'],
  ])('undeclared cookie, %s', (_label, write) => {
    document.cookie = 'tracker=1; path=/';
    const h = install('enforce');
    document.cookie = write;
    expect(document.cookie).toBe('');
    expect(last(h)).toMatchObject({ key: 'tracker', reason: 'deletion', outcome: 'allowed', artefact: null });
  });

  it('declared but unconsented cookie, even in throw mode', () => {
    document.cookie = '_ga=1; path=/';
    const h = install('throw');
    document.cookie = '_ga=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    expect(document.cookie).toBe('');
    expect(last(h)).toMatchObject({ artefact: 'ga', reason: 'deletion', outcome: 'allowed' });
  });

  it('a future expires or positive max-age is a write, not a deletion', () => {
    install('enforce');
    document.cookie = 'tracker=1; expires=Fri, 01 Jan 2100 00:00:00 GMT';
    document.cookie = 'tracker=1; max-age=3600';
    // max-age wins over a past expires, as in the browser
    document.cookie = 'tracker=1; max-age=3600; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    expect(document.cookie).toBe('');
  });

  it('removeItem passes through for undeclared and unconsented keys', () => {
    localStorage.setItem('junk', '1');
    localStorage.setItem('visitor', '1');
    sessionStorage.setItem('junk', '1');
    const h = install('enforce');
    localStorage.removeItem('junk');
    localStorage.removeItem('visitor');
    sessionStorage.removeItem('junk');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(h.observed.map((o) => [o.kind, o.key, o.artefact, o.reason, o.outcome])).toEqual([
      ['localStorage', 'junk', null, 'deletion', 'allowed'],
      ['localStorage', 'visitor', 'ls-analytics', 'deletion', 'allowed'],
      ['sessionStorage', 'junk', null, 'deletion', 'allowed'],
    ]);
  });

  it('reads are untouched', () => {
    document.cookie = 'tracker=1';
    localStorage.setItem('junk', 'v');
    const h = install('throw');
    expect(document.cookie).toBe('tracker=1');
    expect(localStorage.getItem('junk')).toBe('v');
    expect(h.observed).toEqual([]);
  });
});

describe('Storage.prototype', () => {
  it('tells localStorage from sessionStorage by receiver', () => {
    const h = install('enforce');
    localStorage.setItem('theme', 'dark');
    sessionStorage.setItem('theme', 'dark'); // declared for localStorage only
    sessionStorage.setItem('draft', 'x');
    localStorage.setItem('draft', 'x'); // declared for sessionStorage only
    expect(localStorage.getItem('theme')).toBe('dark');
    expect(sessionStorage.getItem('theme')).toBeNull();
    expect(sessionStorage.getItem('draft')).toBe('x');
    expect(localStorage.getItem('draft')).toBeNull();
    expect(h.observed.map((o) => [o.kind, o.key, o.outcome])).toEqual([
      ['localStorage', 'theme', 'allowed'],
      ['sessionStorage', 'theme', 'blocked'],
      ['sessionStorage', 'draft', 'allowed'],
      ['localStorage', 'draft', 'blocked'],
    ]);
  });

  it('blocked writes are silent no-ops outside throw mode', () => {
    for (const mode of ['record', 'report', 'enforce'] as const) {
      install(mode);
      expect(() => localStorage.setItem('visitor', '1')).not.toThrow();
      expect(localStorage.getItem('visitor')).toBeNull();
      handle!.uninstall();
    }
  });

  it('gates on consent', () => {
    install('enforce');
    consent('analytics');
    localStorage.setItem('visitor', '1');
    expect(localStorage.getItem('visitor')).toBe('1');
  });

  it('throw: the registry entry names the storage area', () => {
    install('throw');
    let error: unknown;
    try {
      sessionStorage.setItem('cart:v2', '1');
    } catch (e) {
      error = e;
    }
    expect(isGuardViolation(error) && error.registryEntry).toBe(
      ['- id: cart-v2', '  kind: storage', '  area: session', '  key: "cart:v2"', '  purposes: [TODO]'].join('\n'),
    );
    expect(sessionStorage.getItem('cart:v2')).toBeNull();
  });
});

describe('cookieStore (fake: jsdom has none)', () => {
  function fakeCookieStore() {
    const store = {
      set: vi.fn((..._args: unknown[]) => Promise.resolve('real-set')),
      delete: vi.fn((..._args: unknown[]) => Promise.resolve('real-delete')),
    };
    (window as any).cookieStore = store;
    const original = { set: store.set, delete: store.delete };
    return { store, original };
  }

  it('blocks undeclared and unconsented set() with a resolved promise', async () => {
    const { store, original } = fakeCookieStore();
    const h = install('enforce');
    await expect(store.set('tracker', '1')).resolves.toBeUndefined();
    await expect(store.set({ name: '_ga', value: '1' })).resolves.toBeUndefined();
    expect(original.set).not.toHaveBeenCalled();
    expect(h.observed.map((o) => [o.kind, o.key, o.reason, o.outcome])).toEqual([
      ['cookie', 'tracker', 'undeclared', 'blocked'],
      ['cookie', '_ga', 'unconsented', 'blocked'],
    ]);
  });

  it('passes declared set() through with its arguments, in both call forms', async () => {
    const { store, original } = fakeCookieStore();
    install('enforce');
    await expect(store.set('sid', 'abc')).resolves.toBe('real-set');
    await store.set({ name: 'sid', value: 'def' });
    expect(original.set.mock.calls).toEqual([['sid', 'abc'], [{ name: 'sid', value: 'def' }]]);
  });

  it('always allows delete() and an already-expired set()', async () => {
    const { store, original } = fakeCookieStore();
    const h = install('enforce');
    await expect(store.delete('tracker')).resolves.toBe('real-delete');
    await store.delete({ name: '_ga' });
    await store.set({ name: 'tracker', value: '', expires: Date.now() - 1000 });
    expect(original.delete).toHaveBeenCalledTimes(2);
    expect(original.set).toHaveBeenCalledTimes(1);
    expect(h.observed.every((o) => o.reason === 'deletion' && o.outcome === 'allowed')).toBe(true);
  });

  it('throw mode throws synchronously', () => {
    const { store } = fakeCookieStore();
    install('throw');
    expect(() => store.set('tracker', '1')).toThrowError(/not declared in the registry/);
  });

  it('uninstall restores the original methods', () => {
    const { store, original } = fakeCookieStore();
    install('enforce');
    expect(store.set).not.toBe(original.set);
    handle!.uninstall();
    expect(store.set).toBe(original.set);
    expect(store.delete).toBe(original.delete);
  });
});

describe('indexedDB.open (fake: jsdom has none)', () => {
  function fakeIndexedDB() {
    const request = { real: true };
    const open = vi.fn((..._args: unknown[]) => request);
    (window as any).indexedDB = { open };
    return { open, request };
  }

  it('passes a declared database through', () => {
    const { open, request } = fakeIndexedDB();
    const h = install('enforce');
    expect(window.indexedDB.open('offline', 3)).toBe(request);
    expect(open).toHaveBeenCalledWith('offline', 3);
    expect(last(h)).toMatchObject({ kind: 'indexedDB', key: 'offline', artefact: 'offline-db', outcome: 'allowed' });
  });

  it('blocks undeclared and unconsented databases with a request that fails asynchronously', async () => {
    const { open } = fakeIndexedDB();
    const h = install('enforce');
    const viaProperty = window.indexedDB.open('sneaky');
    const viaListener = window.indexedDB.open('events');
    const onerror = vi.fn();
    const listener = vi.fn();
    const onsuccess = vi.fn();
    viaProperty.onerror = onerror;
    viaProperty.onsuccess = onsuccess;
    viaListener.addEventListener('error', listener);
    expect(open).not.toHaveBeenCalled();
    await flush();
    expect(onerror).toHaveBeenCalledTimes(1);
    expect(onerror.mock.calls[0]![0]).toMatchObject({ type: 'error', target: viaProperty });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(onsuccess).not.toHaveBeenCalled();
    expect(viaProperty.readyState).toBe('done');
    expect(String(viaProperty.error?.message)).toContain('sneaky');
    expect(h.observed.map((o) => [o.key, o.reason, o.outcome])).toEqual([
      ['sneaky', 'undeclared', 'blocked'],
      ['events', 'unconsented', 'blocked'],
    ]);
  });

  it('throw mode throws with an indexeddb registry entry', () => {
    fakeIndexedDB();
    install('throw');
    let error: unknown;
    try {
      window.indexedDB.open('sneaky');
    } catch (e) {
      error = e;
    }
    expect(isGuardViolation(error) && error.registryEntry).toContain('area: indexeddb');
  });
});

describe('inserted <script src> and <iframe src>', () => {
  function insert(tag: 'script' | 'iframe', attrs: Record<string, string>, parent: Element = document.head) {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    parent.appendChild(el);
    return el;
  }

  it('removes an undeclared third-party script and reports it', async () => {
    const report = vi.fn();
    const h = install('enforce', { report });
    const el = insert('script', { src: 'https://evil.example/t.js?uid=42#frag' });
    await flush();
    expect(el.isConnected).toBe(false);
    expect(el.getAttribute('type')).toBe('text/plain');
    expect(last(h)).toMatchObject({
      kind: 'script',
      key: 'https://evil.example/t.js', // query and hash are not part of the key
      artefact: null,
      reason: 'undeclared',
      outcome: 'blocked',
    });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('matches an origin entry by origin, not by string prefix', async () => {
    install('enforce', { isAccepted: () => true });
    const real = insert('script', { src: 'https://plausible.io/js/script.js' });
    const lookalike = insert('script', { src: 'https://plausible.io.evil.example/js/script.js' });
    await flush();
    expect(real.isConnected).toBe(true);
    expect(lookalike.isConnected).toBe(false);
  });

  it('matches a declared path by whole segments: /collect is not /collector', async () => {
    const h = install('enforce', {
      manifest: manifest({
        scripts: [
          { id: 'collect', name: 'https://api.example/collect', categories: [] },
          { id: 'dir', name: 'https://api.example/dir/', categories: [] },
          { id: 'origin', name: 'https://whole.example', categories: [] },
        ],
      }),
    });
    const srcs = [
      'https://api.example/collect',
      'https://api.example/collect/x',
      'https://api.example/collect?x=1',
      'https://api.example/collector',
      'https://api.example/collect-evil',
      'https://api.example/dir/x.js',
      'https://api.example/dir',
      'https://whole.example/any/path.js',
    ];
    const elements = srcs.map((src) => insert('script', { src }));
    await flush();
    expect(elements.map((el) => el.isConnected)).toEqual([true, true, true, false, false, true, false, true]);
    expect(h.observed.map((o) => o.artefact)).toEqual(['collect', 'collect', 'collect', null, null, 'dir', null, 'origin']);
  });

  it('removes a declared script until its category is accepted', async () => {
    const h = install('enforce');
    const before = insert('script', { src: 'https://plausible.io/js/script.js' });
    await flush();
    expect(before.isConnected).toBe(false);
    expect(last(h)).toMatchObject({ artefact: 'plausible', reason: 'unconsented', missing: ['analytics'] });
    consent('analytics');
    const after = insert('script', { src: 'https://plausible.io/js/script.js' });
    await flush();
    expect(after.isConnected).toBe(true);
    expect(last(h)).toMatchObject({ artefact: 'plausible', reason: 'ok', outcome: 'allowed' });
  });

  it('ignores a script that is inert (type="text/plain")', async () => {
    const h = install('enforce');
    const el = insert('script', { src: 'https://evil.example/t.js', type: 'text/plain', 'data-category': 'analytics' });
    await flush();
    expect(el.isConnected).toBe(true);
    expect(h.observed).toEqual([]);
  });

  it('ignores inline scripts', async () => {
    const h = install('enforce');
    const el = document.createElement('script');
    el.type = 'application/json';
    el.textContent = '{}';
    document.head.appendChild(el);
    await flush();
    expect(el.isConnected).toBe(true);
    expect(h.observed).toEqual([]);
  });

  it('allows same-origin scripts through a single "/" entry, most specific prefix wins', async () => {
    const h = install('enforce');
    const relative = insert('script', { src: '/assets/app.js' });
    const bare = insert('script', { src: 'chunk.js' });
    const absolute = insert('script', { src: `${location.origin}/assets/vendor.js` });
    const tracker = insert('script', { src: '/tracking/t.js' });
    const protocolRelative = insert('script', { src: '//cdn.example/app.js' });
    await flush();
    expect([relative, bare, absolute].map((el) => el.isConnected)).toEqual([true, true, true]);
    expect(tracker.isConnected).toBe(false);
    expect(protocolRelative.isConnected).toBe(false);
    expect(h.observed.map((o) => [o.key, o.artefact, o.reason])).toEqual([
      [`${location.origin}/assets/app.js`, 'own-scripts', 'ok'],
      [`${location.origin}/chunk.js`, 'own-scripts', 'ok'],
      [`${location.origin}/assets/vendor.js`, 'own-scripts', 'ok'],
      [`${location.origin}/tracking/t.js`, 'own-tracker', 'unconsented'],
      ['http://cdn.example/app.js', null, 'undeclared'],
    ]);
  });

  it('allows same-origin scripts no entry covers, as first-party, without reporting them', async () => {
    const report = vi.fn();
    const h = install('enforce', { report, manifest: manifest({ scripts: [{ id: 'app', name: '/assets/', categories: [] }] }) });
    const covered = insert('script', { src: '/assets/app.js' });
    const stray = insert('script', { src: '/legacy/old.js?v=2' });
    await flush();
    expect(covered.isConnected).toBe(true);
    expect(stray.isConnected).toBe(true);
    expect(stray.getAttribute('type')).toBeNull();
    expect(h.observed.map((o) => [o.key, o.artefact, o.reason, o.outcome])).toEqual([
      [`${location.origin}/assets/app.js`, 'app', 'ok', 'allowed'],
      [`${location.origin}/legacy/old.js`, null, 'first-party', 'allowed'],
    ]);
    expect(report).not.toHaveBeenCalled();
  });

  it('allows first-party scripts and iframes in every mode, with an empty manifest list', async () => {
    for (const mode of ['throw', 'record', 'report', 'enforce'] as const) {
      const h = install(mode, { manifest: manifest({ scripts: [], iframes: [] }) });
      const script = insert('script', { src: '/assets/site.js' });
      const frame = insert('iframe', { src: '/embed.html' }, document.body);
      await flush();
      expect([mode, script.isConnected, frame.isConnected]).toEqual([mode, true, true]);
      expect(h.observed.map((o) => [o.kind, o.reason, o.outcome])).toEqual([
        ['script', 'first-party', 'allowed'],
        ['iframe', 'first-party', 'allowed'],
      ]);
      h.uninstall();
      script.remove();
      frame.remove();
    }
  });

  it('still applies the consent requirement of a same-origin entry that matches', async () => {
    const h = install('enforce', { manifest: manifest({ scripts: [{ id: 'own-tracker', name: '/tracking/', categories: ['analytics'] }] }) });
    const tracker = insert('script', { src: '/tracking/t.js' });
    await flush();
    expect(tracker.isConnected).toBe(false);
    expect(last(h)).toMatchObject({ artefact: 'own-tracker', reason: 'unconsented', outcome: 'blocked' });
  });

  it('does not extend the first-party allowance to another origin, port or scheme', async () => {
    const h = install('enforce', { manifest: manifest({ scripts: [] }) });
    const u = new URL(location.origin);
    const otherPort = insert('script', { src: `${u.protocol}//${u.hostname}:${u.port === '8099' ? '8098' : '8099'}/a.js` });
    const sub = insert('script', { src: `${u.protocol}//cdn.${u.host}/a.js` });
    await flush();
    expect([otherPort.isConnected, sub.isConnected]).toEqual([false, false]);
    expect(h.observed.map((o) => o.reason)).toEqual(['undeclared', 'undeclared']);
  });

  it('matches pattern entries against the URL', async () => {
    install('enforce', {
      manifest: manifest({ scripts: [{ id: 'cdn', pattern: '^https://[a-z0-9]+\\.cdn\\.example/', categories: [] }] }),
    });
    const ok = insert('script', { src: 'https://a1.cdn.example/lib.js' });
    const no = insert('script', { src: 'https://cdn.example/lib.js' });
    await flush();
    expect(ok.isConnected).toBe(true);
    expect(no.isConnected).toBe(false);
  });

  it('checks iframes against manifest.iframes, including nested ones and a src set after insertion', async () => {
    const h = install('enforce');
    const direct = insert('iframe', { src: 'https://www.youtube-nocookie.com/embed/abc' }, document.body);
    const wrapper = document.createElement('div');
    wrapper.innerHTML = '<p><iframe src="https://ads.example/frame"></iframe></p>';
    document.body.appendChild(wrapper);
    const late = document.createElement('iframe');
    document.body.appendChild(late);
    await flush();
    expect(late.isConnected).toBe(true); // no src yet: nothing to check
    late.setAttribute('src', 'https://ads.example/late');
    await flush();
    expect(direct.isConnected).toBe(false);
    expect(wrapper.querySelector('iframe')).toBeNull();
    expect(late.isConnected).toBe(false);
    expect(h.observed.map((o) => [o.kind, o.key, o.artefact, o.reason])).toEqual([
      ['iframe', 'https://www.youtube-nocookie.com/embed/abc', 'youtube', 'unconsented'],
      ['iframe', 'https://ads.example/frame', null, 'undeclared'],
      ['iframe', 'https://ads.example/late', null, 'undeclared'],
    ]);
  });

  it('allows a consented iframe, ignores about:blank, and decides once per insertion', async () => {
    const h = install('enforce', { isAccepted: (c) => c === 'marketing' });
    const embed = insert('iframe', { src: 'https://www.youtube-nocookie.com/embed/abc' }, document.body);
    const blank = insert('iframe', { src: 'about:blank' }, document.body);
    await flush();
    expect(embed.isConnected).toBe(true);
    expect(blank.isConnected).toBe(true);
    expect(h.observed).toHaveLength(1);
  });

  it('record: an undeclared script stays and is recorded', async () => {
    const h = install('record');
    const el = insert('script', { src: 'https://evil.example/t.js' });
    await flush();
    expect(el.isConnected).toBe(true);
    expect(last(h)).toMatchObject({ kind: 'script', reason: 'undeclared', outcome: 'allowed' });
  });

  it('throw: removes the node and surfaces the error as an uncaught window error', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      install('throw');
      const el = insert('script', { src: 'https://evil.example/t.js' });
      await flush();
      expect(el.isConnected).toBe(false);
      expect(errors).toHaveLength(1);
      const error = errors[0];
      expect(isGuardViolation(error) && error.registryEntry).toBe(
        [
          '- id: evil-example-t-js',
          '  kind: script',
          '  src: "https://evil.example/t.js"',
          '  purposes: [TODO]',
          '  processor: TODO',
        ].join('\n'),
      );
    } finally {
      window.removeEventListener('error', onError);
    }
  });

  it('stops observing after uninstall', async () => {
    const h = install('enforce');
    h.uninstall();
    const el = insert('script', { src: 'https://evil.example/t.js' });
    await flush();
    expect(el.isConnected).toBe(true);
    expect(h.observed).toEqual([]);
  });
});

describe('network observation (opt-in, never blocks)', () => {
  function fakeNetwork() {
    const fetchImpl = vi.fn((..._args: unknown[]) => Promise.resolve('response'));
    const beacon = vi.fn((..._args: unknown[]) => true);
    const original = { fetch: window.fetch, hadBeacon: 'sendBeacon' in navigator };
    (window as any).fetch = fetchImpl;
    (navigator as any).sendBeacon = beacon;
    const restore = () => {
      (window as any).fetch = original.fetch;
      delete (navigator as any).sendBeacon;
    };
    return { fetchImpl, beacon, restore };
  }

  it('is off by default', () => {
    const { fetchImpl, restore } = fakeNetwork();
    try {
      const h = install('record');
      expect(window.fetch).toBe(fetchImpl);
      void window.fetch('https://api.example/x');
      expect(h.observed).toEqual([]);
    } finally {
      restore();
    }
  });

  it('records each origin once for fetch, XMLHttpRequest and sendBeacon and lets the calls through', async () => {
    const { fetchImpl, beacon, restore } = fakeNetwork();
    try {
      const h = install('enforce', { observeNetwork: true });
      await expect(window.fetch('https://api.example/x?token=1')).resolves.toBe('response');
      void window.fetch(new URL('https://api.example/y'));
      void window.fetch({ url: 'https://img.example/p.gif' } as Request);
      void window.fetch('/same-origin');
      new XMLHttpRequest().open('GET', 'https://xhr.example/data');
      expect(navigator.sendBeacon('https://beacon.example/b', 'payload')).toBe(true);
      expect(fetchImpl).toHaveBeenCalledTimes(4);
      expect(beacon).toHaveBeenCalledWith('https://beacon.example/b', 'payload');
      expect(h.observed.map((o) => [o.kind, o.key, o.reason, o.outcome])).toEqual([
        ['network', 'https://api.example', 'observed', 'allowed'],
        ['network', 'https://img.example', 'observed', 'allowed'],
        ['network', location.origin, 'observed', 'allowed'],
        ['network', 'https://xhr.example', 'observed', 'allowed'],
        ['network', 'https://beacon.example', 'observed', 'allowed'],
      ]);
      h.uninstall();
      expect(window.fetch).toBe(fetchImpl);
      expect(navigator.sendBeacon).toBe(beacon);
    } finally {
      restore();
    }
  });
});

describe('network observation against manifest.endpoints', () => {
  function withFetch(run: () => void) {
    const original = window.fetch;
    (window as any).fetch = vi.fn(() => Promise.resolve('response'));
    try {
      run();
    } finally {
      (window as any).fetch = original;
    }
  }
  const network = (h: GuardHandle) => h.observed.filter((o) => o.kind === 'network');

  it('labels an origin declared (with the artefact) or undeclared, and never blocks', () => {
    withFetch(() => {
      const h = install('enforce', { observeNetwork: true });
      consentWith(['analytics'], { analytics: ['plausible'] });
      void window.fetch('https://plausible.io/api/event');
      void window.fetch('https://plausible.io/api/event?again=1');
      void window.fetch('https://plausible.io/other');
      void window.fetch('/api/items');
      void window.fetch('/elsewhere');
      void window.fetch('https://px.acme.example/p.gif?id=1');
      void window.fetch('https://unknown.example/x');
      expect(window.fetch).toBeDefined();
      expect(network(h).map((o) => [o.key, o.artefact, o.declared, o.outcome, o.reason])).toEqual([
        ['https://plausible.io', 'plausible-events', true, 'allowed', 'observed'],
        ['https://plausible.io', null, false, 'allowed', 'observed'],
        [location.origin, 'own-api', true, 'allowed', 'observed'],
        [location.origin, null, false, 'allowed', 'observed'],
        ['https://px.acme.example', 'pixels', true, 'allowed', 'observed'],
        ['https://unknown.example', null, false, 'allowed', 'observed'],
      ]);
    });
  });

  it('notes missing consent on a declared endpoint, still without blocking', () => {
    withFetch(() => {
      const h = install('throw', { observeNetwork: true });
      consentWith(['analytics'], { analytics: [] });
      expect(() => void window.fetch('https://plausible.io/api/event')).not.toThrow();
      expect(window.fetch).not.toBeUndefined();
      expect(network(h)).toMatchObject([
        {
          key: 'https://plausible.io',
          artefact: 'plausible-events',
          declared: true,
          reason: 'observed',
          outcome: 'allowed',
          missing: [],
          missingServices: [{ category: 'analytics', service: 'plausible' }],
        },
      ]);
    });
  });

  it('labels everything undeclared when the manifest has no endpoints list (older manifest)', () => {
    withFetch(() => {
      const old = { ...manifest(), endpoints: undefined } as unknown as GuardManifest;
      const h = install('enforce', { observeNetwork: true, manifest: old });
      void window.fetch('/api/items');
      expect(network(h)).toMatchObject([{ key: location.origin, artefact: null, declared: false, outcome: 'allowed' }]);
      // and the rest of the guard is unaffected
      document.cookie = 'sid=1';
      expect(document.cookie).toContain('sid=1');
    });
  });
});

describe('reportUrl', () => {
  it('sends reports with the sendBeacon captured before patching, without observing itself', () => {
    const beacon = vi.fn((..._args: unknown[]) => true);
    (navigator as any).sendBeacon = beacon;
    try {
      const h = install('enforce', { reportUrl: '/__ck/report', observeNetwork: true });
      expect(navigator.sendBeacon).not.toBe(beacon);
      document.cookie = 'tracker=1';
      expect(beacon).toHaveBeenCalledTimes(1);
      const [url, body] = beacon.mock.calls[0] as [string, string];
      expect(url).toBe('/__ck/report');
      expect(JSON.parse(body)).toMatchObject({
        v: 1,
        path: location.pathname,
        observation: { kind: 'cookie', key: 'tracker', reason: 'undeclared', outcome: 'blocked', mode: 'enforce' },
      });
      expect(h.observed.filter((o) => o.kind === 'network')).toEqual([]);
    } finally {
      handle!.uninstall();
      delete (navigator as any).sendBeacon;
    }
  });
});

describe('robustness', () => {
  it('a throwing report callback does not reach the page', () => {
    install('enforce', {
      report: () => {
        throw new Error('reporter exploded');
      },
    });
    expect(() => {
      document.cookie = 'tracker=1';
    }).not.toThrow();
    expect(document.cookie).toBe('');
  });

  it('enforce: an invalid pattern is reported and the entry dropped, so its keys are undeclared', () => {
    const report = vi.fn();
    const h = install('enforce', {
      report,
      manifest: manifest({ cookies: [{ id: 'broken', pattern: '(', categories: [] }, { id: 'session', name: 'sid', categories: [] }] }),
    });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatchObject({ kind: 'cookie', key: '(', artefact: 'broken', reason: 'internal-error' });
    expect(report.mock.calls[0]![0].error).toEqual(expect.any(String));
    document.cookie = '(=1';
    document.cookie = 'sid=1';
    expect(document.cookie).toBe('sid=1');
    expect(last(h)).toMatchObject({ key: 'sid', outcome: 'allowed' });
  });

  it('report: internal errors are reported even when sampled out', () => {
    const report = vi.fn();
    install('report', { report, sampleRate: 0, manifest: manifest({ cookies: [{ id: 'broken', pattern: '(', categories: [] }] }) });
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('throw: an invalid manifest fails loudly at install and leaves nothing patched', () => {
    const before = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    expect(() =>
      installGuard({ mode: 'throw', manifest: manifest({ cookies: [{ id: 'broken', pattern: '(', categories: [] }] }) }),
    ).toThrow();
    expect(Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')).toEqual(before);
  });

  it.each(['record', 'report', 'enforce'] as const)(
    '%s: a manifest with a missing section fails closed for writes, open for deletions',
    (mode) => {
      localStorage.setItem('junk', '1');
      const report = vi.fn();
      const broken = { ...manifest(), localStorage: undefined } as unknown as GuardManifest;
      const h = install(mode, { report, manifest: broken });
      expect(() => localStorage.setItem('theme', 'dark')).not.toThrow();
      expect(localStorage.getItem('theme')).toBeNull();
      expect(last(h)).toMatchObject({ kind: 'localStorage', key: 'theme', reason: 'internal-error', outcome: 'blocked' });
      localStorage.removeItem('junk');
      expect(localStorage.getItem('junk')).toBeNull();
      // the other surfaces keep working
      document.cookie = 'sid=1';
      expect(document.cookie).toBe('sid=1');
      expect(report).toHaveBeenCalled();
    },
  );

  it('throw: an internal error at decision time throws', () => {
    const broken = manifest();
    install('throw', { manifest: broken });
    // Sabotage after install: the compiled entry now has categories that cannot be iterated.
    Object.defineProperty(broken.cookies[1], 'categories', {
      get() {
        throw new Error('boom');
      },
    });
    expect(() => {
      document.cookie = 'sid=1';
    }).toThrowError(/guard failed internally: boom/);
    expect(document.cookie).toBe('');
  });

  it('caps the observation list outside record mode', () => {
    const h = install('enforce');
    for (let i = 0; i < 1100; i++) localStorage.setItem('theme', String(i));
    expect(h.observed).toHaveLength(1000);
    expect(localStorage.getItem('theme')).toBe('1099');
  });
});

describe('install marker', () => {
  it('sets window.__ck_guard with the mode once installed, and removes it on uninstall', () => {
    expect((window as any).__ck_guard).toBeUndefined();
    const h = install('enforce');
    expect((window as any).__ck_guard).toEqual({ mode: 'enforce' });
    h.uninstall();
    expect((window as any).__ck_guard).toBeUndefined();
  });
});

describe('uninstall', () => {
  it('restores every patched descriptor and method', () => {
    const cookie = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!;
    const setItem = Storage.prototype.setItem;
    const removeItem = Storage.prototype.removeItem;
    const setItemDesc = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    const xhrOpen = XMLHttpRequest.prototype.open;

    const h = install('enforce', { observeNetwork: true });
    expect(Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!.set).not.toBe(cookie.set);
    expect(Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!.get).toBe(cookie.get);
    expect(Storage.prototype.setItem).not.toBe(setItem);
    expect(Storage.prototype.removeItem).not.toBe(removeItem);
    expect(XMLHttpRequest.prototype.open).not.toBe(xhrOpen);

    h.uninstall();
    expect(Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')).toEqual(cookie);
    expect(Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')!.set).toBe(cookie.set);
    expect(Storage.prototype.setItem).toBe(setItem);
    expect(Storage.prototype.removeItem).toBe(removeItem);
    expect(Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem')).toEqual(setItemDesc);
    expect(XMLHttpRequest.prototype.open).toBe(xhrOpen);

    document.cookie = 'tracker=1';
    localStorage.setItem('junk', '1');
    expect(document.cookie).toBe('tracker=1');
    expect(localStorage.getItem('junk')).toBe('1');
    expect(() => h.uninstall()).not.toThrow();
  });
});
