// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieConsentAccepted, createStorage, storageDeclarations, type IsAccepted, type StorageWindow } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

const declarations = storageDeclarations(fixtureRegistry());

/** Consent state the tests can flip between calls: categories, and services as "category/service". */
function consent(...accepted: string[]) {
  const state = new Set(accepted);
  const isAccepted: IsAccepted = (category, service) => state.has(service === undefined ? category : `${category}/${service}`);
  return { state, isAccepted };
}

/** A window whose `document.cookie` records what was assigned, to assert the exact attribute string. */
function recordingWindow() {
  const written: string[] = [];
  const win: StorageWindow = {
    document: {
      get cookie() {
        return '';
      },
      set cookie(value: string) {
        written.push(value);
      },
    },
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
  };
  return { win, written };
}

function clearCookies() {
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0]!.trim();
    if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearCookies();
});

describe('local and session storage', () => {
  it('round-trips JSON values for a key that needs no consent', () => {
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    expect(storage.local.get('theme')).toBeUndefined();
    expect(storage.local.set('theme', { mode: 'dark', contrast: 2 })).toEqual({ ok: true });
    expect(localStorage.getItem('theme')).toBe('{"mode":"dark","contrast":2}');
    expect(storage.local.get('theme')).toEqual({ mode: 'dark', contrast: 2 });
    expect(storage.local.remove('theme')).toEqual({ ok: true });
    expect(localStorage.getItem('theme')).toBeNull();
  });

  it('refuses a write without consent, with the missing categories, and writes nothing', () => {
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    expect(storage.session.set('funnel', 1)).toEqual({ ok: false, reason: 'not_consented', missing: ['analytics'] });
    expect(sessionStorage.getItem('funnel')).toBeNull();
  });

  it('checks consent at call time, not at creation', () => {
    const { state, isAccepted } = consent();
    const storage = createStorage({ declarations, isAccepted });
    expect(storage.session.set('funnel', 1).ok).toBe(false);
    state.add('analytics');
    expect(storage.session.set('funnel', 1)).toEqual({ ok: true });
    state.delete('analytics');
    expect(storage.session.set('funnel', 2).ok).toBe(false);
    expect(storage.session.get('funnel')).toBe(1);
  });

  it('reads and removes without consent, so cleanup after withdrawal works', () => {
    sessionStorage.setItem('funnel', '3');
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    expect(storage.session.get('funnel')).toBe(3);
    expect(storage.session.remove('funnel')).toEqual({ ok: true });
    expect(sessionStorage.getItem('funnel')).toBeNull();
  });

  it('returns text that is not JSON as the raw string, and applies a validator when given one', () => {
    localStorage.setItem('theme', 'dark');
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    expect(storage.local.get('theme')).toBe('dark');
    const isNumber = (value: unknown): value is number => typeof value === 'number';
    expect(storage.local.get('theme', isNumber)).toBeUndefined();
    localStorage.setItem('theme', '7');
    expect(storage.local.get('theme', isNumber)).toBe(7);
  });

  it('refuses undeclared keys from untyped code, including prototype property names', () => {
    const storage = createStorage({ declarations, isAccepted: consent('analytics', 'marketing').isAccepted });
    expect(storage.local.set('nope', 1)).toEqual({ ok: false, reason: 'undeclared' });
    expect(storage.local.set('toString', 1)).toEqual({ ok: false, reason: 'undeclared' });
    expect(storage.local.get('nope')).toBeUndefined();
    expect(storage.local.remove('nope')).toEqual({ ok: false, reason: 'undeclared' });
    expect(storage.session.set('theme', 1)).toEqual({ ok: false, reason: 'undeclared' });
    expect(localStorage.length).toBe(0);
  });

  it('refuses values JSON cannot represent', () => {
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(storage.local.set('theme', cyclic)).toEqual({ ok: false, reason: 'unserialisable' });
    expect(storage.local.set('theme', undefined)).toEqual({ ok: false, reason: 'unserialisable' });
  });

  it('never throws when the browser refuses or isAccepted throws', () => {
    const broken: StorageWindow = {
      document: window.document,
      sessionStorage: window.sessionStorage,
      localStorage: {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => { throw new Error('SecurityError'); },
      },
    };
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted, window: broken });
    expect(storage.local.set('theme', 1)).toEqual({ ok: false, reason: 'unavailable' });
    expect(storage.local.get('theme')).toBeUndefined();
    expect(storage.local.remove('theme')).toEqual({ ok: false, reason: 'unavailable' });

    const throwing = createStorage({ declarations, isAccepted: () => { throw new Error('not ready'); } });
    expect(throwing.session.set('funnel', 1)).toEqual({ ok: false, reason: 'not_consented', missing: ['analytics'] });
  });
});

describe('pattern-declared keys', () => {
  it('validates the concrete key against the pattern on every operation', () => {
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    const drafts = storage.local.matching('draft-keys');
    expect(drafts.set('draft:12', { body: 'hi' })).toEqual({ ok: true });
    expect(drafts.get('draft:12')).toEqual({ body: 'hi' });
    expect(drafts.set('draft:abc', 1)).toEqual({ ok: false, reason: 'key_mismatch', pattern: '^draft:[0-9]+$' });
    localStorage.setItem('other', '1');
    expect(drafts.get('other')).toBeUndefined();
    expect(drafts.remove('other')).toEqual({ ok: false, reason: 'key_mismatch', pattern: '^draft:[0-9]+$' });
    expect(localStorage.getItem('other')).toBe('1');
    expect(drafts.remove('draft:12')).toEqual({ ok: true });
    expect(localStorage.getItem('draft:12')).toBeNull();
  });

  it('refuses an unknown pattern id', () => {
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    expect(storage.local.matching('nope').set('draft:1', 1)).toEqual({ ok: false, reason: 'undeclared' });
  });
});

describe('services and third-party keys', () => {
  it('requires the service to be accepted within every required category', () => {
    const { state, isAccepted } = consent('analytics');
    const storage = createStorage({ declarations, isAccepted });
    const cache = storage.session.matching('stats-cache');
    expect(cache.setThirdParty('stats:a', 1)).toEqual({ ok: false, reason: 'not_consented', missing: ['analytics'], service: 'plausible' });
    state.add('analytics/plausible');
    expect(cache.setThirdParty('stats:a', 1)).toEqual({ ok: true });
  });

  it('requires ALL consent categories, and ignores non-consent purposes', () => {
    const { state, isAccepted } = consent('analytics', 'analytics/plausible');
    const storage = createStorage({ declarations, isAccepted });
    expect(storage.cookies.setThirdParty('_ads', 1)).toEqual({ ok: false, reason: 'not_consented', missing: ['marketing'], service: 'plausible' });
    state.add('marketing').add('marketing/plausible');
    expect(storage.cookies.setThirdParty('_ads', 1)).toEqual({ ok: true });
  });

  it('refuses a plain set on a third-party key even with consent, but still reads and removes it', () => {
    const storage = createStorage({ declarations, isAccepted: () => true });
    expect(storage.cookies.set('_ads', 1)).toEqual({ ok: false, reason: 'third_party' });
    expect(storage.session.matching('stats-cache').set('stats:a', 1)).toEqual({ ok: false, reason: 'third_party' });
    document.cookie = '_ads=%22x%22; Path=/';
    expect(storage.cookies.get('_ads')).toBe('x');
    expect(storage.cookies.remove('_ads')).toEqual({ ok: true });
    expect(storage.cookies.get('_ads')).toBeUndefined();
  });

  it('does not treat a first-party processor as third party, but still requires its service', () => {
    const { state, isAccepted } = consent('analytics');
    const storage = createStorage({ declarations, isAccepted });
    expect(storage.cookies.set('visit', 1)).toMatchObject({ reason: 'not_consented', service: 'own-stats' });
    state.add('analytics/own-stats');
    expect(storage.cookies.set('visit', 1)).toEqual({ ok: true });
  });
});

describe('cookies', () => {
  it('round-trips through document.cookie, URL-encoding the JSON', () => {
    const storage = createStorage({ declarations, isAccepted: () => true });
    expect(storage.cookies.setThirdParty('_ads', { id: 'a;b=c', n: 1 })).toEqual({ ok: true });
    expect(document.cookie).toContain('_ads=%7B%22id%22%3A%22a%3Bb%3Dc%22%2C%22n%22%3A1%7D');
    expect(storage.cookies.get('_ads')).toEqual({ id: 'a;b=c', n: 1 });
    expect(storage.cookies.remove('_ads')).toEqual({ ok: true });
    expect(document.cookie).not.toContain('_ads=');
  });

  it('takes expiry and attributes from the declaration', () => {
    const { win, written } = recordingWindow();
    const storage = createStorage({ declarations, isAccepted: () => true, window: win });
    storage.cookies.set('prefs', 'a');
    storage.cookies.set('visit', 1);
    storage.cookies.matching('stats-cookie').setThirdParty('_stats_x', 1);
    expect(written).toEqual([
      'prefs=%22a%22; Path=/; Max-Age=2592000; SameSite=Lax; Secure',
      'visit=1; Path=/; Max-Age=31536000; Domain=.example.com',
      '_stats_x=1; Path=/; Max-Age=86400',
    ]);
  });

  it('removes with the declared domain and Max-Age=0', () => {
    const { win, written } = recordingWindow();
    const storage = createStorage({ declarations, isAccepted: () => false, window: win });
    expect(storage.cookies.remove('visit')).toEqual({ ok: true });
    expect(written).toEqual(['visit=; Path=/; Max-Age=0; Domain=.example.com']);
  });

  it('exposes nothing for an HttpOnly cookie', () => {
    const { win, written } = recordingWindow();
    const storage = createStorage({ declarations, isAccepted: () => true, window: win });
    expect(storage.cookies.set('sid', 'x')).toEqual({ ok: false, reason: 'http_only' });
    expect(storage.cookies.remove('sid')).toEqual({ ok: false, reason: 'http_only' });
    expect(storage.cookies.get('sid')).toBeUndefined();
    expect(written).toEqual([]);
  });

  it('refuses a pattern-matched name that is not a legal cookie name', () => {
    const { win, written } = recordingWindow();
    const storage = createStorage({ declarations, isAccepted: () => true, window: win });
    expect(storage.cookies.matching('stats-cookie').setThirdParty('_stats_a; Domain=evil.example', 1)).toEqual({ ok: false, reason: 'invalid_key' });
    expect(written).toEqual([]);
  });
});

describe('openDatabase', () => {
  const request = {} as IDBOpenDBRequest;
  const open = vi.fn(() => request);
  const win: StorageWindow = { document: window.document, localStorage: window.localStorage, sessionStorage: window.sessionStorage, indexedDB: { open } };

  it('gates indexedDB.open on the declared database name and consent', () => {
    const { state, isAccepted } = consent();
    const storage = createStorage({ declarations, isAccepted, window: win });
    expect(storage.openDatabase('offline', 2)).toEqual({ ok: true, request });
    expect(open).toHaveBeenLastCalledWith('offline', 2);
    expect(storage.openDatabase('stats')).toEqual({ ok: false, reason: 'not_consented', missing: ['analytics'] });
    expect(storage.openDatabase('nope')).toEqual({ ok: false, reason: 'undeclared' });
    expect(open).toHaveBeenCalledTimes(1);
    state.add('analytics');
    expect(storage.openDatabase('stats').ok).toBe(true);
  });

  it('reports unavailable when the browser has no indexedDB', () => {
    const storage = createStorage({ declarations, isAccepted: () => true });
    expect(storage.openDatabase('offline')).toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('cookieConsentAccepted', () => {
  const write = (value: unknown) => {
    document.cookie = `cc_cookie=${encodeURIComponent(typeof value === 'string' ? value : JSON.stringify(value))}; Path=/`;
  };

  it("reads categories and services from CookieConsent's cookie on every call", () => {
    const isAccepted = cookieConsentAccepted();
    expect(isAccepted('analytics')).toBe(false);
    write({ categories: ['necessary', 'analytics'], revision: 0, services: { necessary: [], analytics: ['plausible'] } });
    expect(isAccepted('analytics')).toBe(true);
    expect(isAccepted('marketing')).toBe(false);
    expect(isAccepted('analytics', 'plausible')).toBe(true);
    expect(isAccepted('analytics', 'other')).toBe(false);
    expect(isAccepted('necessary', 'plausible')).toBe(false);
    expect(isAccepted('marketing', 'plausible')).toBe(false);
  });

  it('fails closed on anything missing or malformed', () => {
    const isAccepted = cookieConsentAccepted();
    for (const value of ['not json', '%E0%A4%A', 'null', '[]', { categories: 'analytics' }, { categories: ['analytics'] }, { categories: ['analytics'], services: { analytics: 'plausible' } }]) {
      clearCookies();
      write(value);
      expect(isAccepted('analytics', 'plausible'), JSON.stringify(value)).toBe(false);
    }
    expect(cookieConsentAccepted('cc_cookie', { get cookie(): string { throw new Error('denied'); } })('analytics')).toBe(false);
  });

  it('honours a custom cookie name and drives the facade', () => {
    document.cookie = `consent=${encodeURIComponent(JSON.stringify({ categories: ['analytics'], services: {} }))}; Path=/`;
    const storage = createStorage({ declarations, isAccepted: cookieConsentAccepted('consent') });
    expect(storage.session.set('funnel', 1)).toEqual({ ok: true });
    expect(createStorage({ declarations, isAccepted: cookieConsentAccepted() }).session.set('funnel', 1).ok).toBe(false);
  });
});

describe('clearUnconsented', () => {
  /** Everything the fixture declares, plus undeclared entries, present in the browser. */
  function fill() {
    document.cookie = 'prefs=1; Path=/';
    document.cookie = 'visit=1; Path=/';
    document.cookie = '_ads=1; Path=/';
    document.cookie = '_stats_a=1; Path=/';
    document.cookie = '_stats_b=1; Path=/';
    document.cookie = 'mystery=1; Path=/';
    localStorage.setItem('theme', '"dark"');
    localStorage.setItem('draft:1', '"x"');
    localStorage.setItem('mystery', '1');
    sessionStorage.setItem('funnel', '1');
    sessionStorage.setItem('stats:a', '1');
    sessionStorage.setItem('stats:b', '1');
    sessionStorage.setItem('mystery', '1');
  }
  const cookieNames = () => document.cookie.split(';').map((pair) => pair.split('=')[0]!.trim()).filter(Boolean).sort();

  it('removes every declared cookie and storage key whose consent is not met, and says what it removed', () => {
    fill();
    const storage = createStorage({ declarations, isAccepted: consent().isAccepted });
    const removed = storage.clearUnconsented().filter((entry) => entry.area !== 'indexedDB');
    expect(removed).toEqual([
      { area: 'cookies', key: '_ads', id: 'ads-cookie' },
      { area: 'cookies', key: 'visit', id: 'visit-cookie' },
      { area: 'cookies', key: '_stats_a', id: 'stats-cookie' },
      { area: 'cookies', key: '_stats_b', id: 'stats-cookie' },
      { area: 'session', key: 'funnel', id: 'funnel-key' },
      { area: 'session', key: 'stats:a', id: 'stats-cache' },
      { area: 'session', key: 'stats:b', id: 'stats-cache' },
    ]);
    // Always-allowed and undeclared entries are untouched.
    expect(cookieNames()).toEqual(['mystery', 'prefs']);
    expect(Object.keys(localStorage).sort()).toEqual(['draft:1', 'mystery', 'theme']);
    expect(Object.keys(sessionStorage)).toEqual(['mystery']);
  });

  it('keeps what is consented, judging category and service like a write', () => {
    fill();
    const { isAccepted } = consent('analytics', 'analytics/own-stats');
    const storage = createStorage({ declarations, isAccepted });
    const removed = storage.clearUnconsented().filter((entry) => entry.area !== 'indexedDB');
    // analytics is on, but the plausible service inside it is not; _ads also needs marketing.
    expect(removed.map((entry) => entry.key)).toEqual(['_ads', '_stats_a', '_stats_b', 'stats:a', 'stats:b']);
    expect(cookieNames()).toEqual(['mystery', 'prefs', 'visit']);
    expect(sessionStorage.getItem('funnel')).toBe('1');
  });

  it('removes nothing, and lists nothing, when everything is consented or nothing is there', () => {
    const all = consent('analytics', 'marketing', 'analytics/plausible', 'marketing/plausible', 'analytics/own-stats');
    fill();
    expect(createStorage({ declarations, isAccepted: all.isAccepted }).clearUnconsented()).toEqual([]);
    expect(cookieNames()).toHaveLength(6);
    localStorage.clear();
    sessionStorage.clear();
    clearCookies();
    expect(createStorage({ declarations, isAccepted: consent().isAccepted }).clearUnconsented().filter((e) => e.area !== 'indexedDB')).toEqual([]);
  });

  it('lets an exact declaration win over a pattern that also matches the key', () => {
    const overlapping = {
      ...declarations,
      local: {
        keys: { 'stats:keep': { id: 'keep', categories: [] } },
        patterns: { tracked: { id: 'tracked', categories: ['analytics'], pattern: '^stats:' } },
      },
    };
    localStorage.setItem('stats:keep', '1');
    localStorage.setItem('stats:drop', '1');
    const storage = createStorage({ declarations: overlapping, isAccepted: consent().isAccepted });
    expect(storage.clearUnconsented().filter((e) => e.area === 'local')).toEqual([{ area: 'local', key: 'stats:drop', id: 'tracked' }]);
    expect(localStorage.getItem('stats:keep')).toBe('1');
  });

  it('expires a cookie with its declared domain, and never tries an HttpOnly one', () => {
    const { win, written } = recordingWindow();
    Object.defineProperty(win.document, 'cookie', {
      get: () => 'visit=1; sid=abc',
      set: (value: string) => void written.push(value),
    });
    const httpOnlyConsentBound = {
      ...declarations,
      cookies: {
        keys: { ...declarations.cookies.keys, sid: { id: 'sid', categories: ['analytics'], attributes: { path: '/' as const }, httpOnly: true } },
        patterns: {},
      },
    };
    const storage = createStorage({ declarations: httpOnlyConsentBound, isAccepted: consent().isAccepted, window: win });
    // The stub never drops the cookie, so nothing is reported as removed.
    expect(storage.clearUnconsented().filter((e) => e.area === 'cookies')).toEqual([]);
    expect(written[0]).toBe('visit=; Path=/; Max-Age=0; Domain=.example.com');
    expect(written.some((value) => value.startsWith('sid='))).toBe(false);
  });

  it('requests deletion of unconsented, exactly-named IndexedDB databases', () => {
    const deleted: string[] = [];
    const { win } = recordingWindow();
    const withIdb: StorageWindow = { ...win, document: win.document, indexedDB: { open: vi.fn(), deleteDatabase: (name: string) => void deleted.push(name) } };
    const none = createStorage({ declarations, isAccepted: consent().isAccepted, window: withIdb });
    expect(none.clearUnconsented()).toEqual([{ area: 'indexedDB', key: 'stats', id: 'stats-db', pending: true }]);
    expect(deleted).toEqual(['stats']);
    const granted = createStorage({ declarations, isAccepted: consent('analytics').isAccepted, window: withIdb });
    expect(granted.clearUnconsented()).toEqual([]);
    expect(deleted).toEqual(['stats']);
  });

  it('never throws: no window, storage that throws, an isAccepted that throws', () => {
    const noWindow = createStorage({ declarations, isAccepted: consent().isAccepted, window: undefined });
    const original = (globalThis as { window?: unknown }).window;
    try {
      delete (globalThis as { window?: unknown }).window;
      expect(noWindow.clearUnconsented()).toEqual([]);
    } finally {
      (globalThis as { window?: unknown }).window = original;
    }
    const broken = {
      document: {
        get cookie(): string {
          throw new Error('denied');
        },
      },
      get localStorage(): never {
        throw new Error('denied');
      },
      get sessionStorage(): never {
        throw new Error('denied');
      },
    } as unknown as StorageWindow;
    expect(createStorage({ declarations, isAccepted: consent().isAccepted, window: broken }).clearUnconsented()).toEqual([]);

    // A throwing isAccepted counts as not accepted, as for writes.
    sessionStorage.setItem('funnel', '1');
    const throwing = createStorage({ declarations, isAccepted: () => { throw new Error('boom'); } });
    expect(throwing.clearUnconsented().map((e) => e.key)).toContain('funnel');
    expect(sessionStorage.getItem('funnel')).toBeNull();
  });
});
