// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consentReceipt, installConsentReceipts, sendConsentReceipt, type ConsentReceipt, type ReceiptSettings } from './index.ts';

const SETTINGS: ReceiptSettings = {
  endpoint: '/consent-receipts',
  policyHash: 'a'.repeat(64),
  revision: 3,
  purposes: { media: 1, analytics: 2 },
};
const NOW = new Date('2026-11-28T09:30:00.000Z');
const COOKIE = { consentId: '6f1c2a5e-0000-4000-8000-000000000001', categories: ['necessary', 'analytics'], services: {}, revision: 3, languageCode: 'en' };

/** What CookieConsent does on a decision: a CustomEvent on window, with the consent cookie's value as `detail.cookie`. */
const decide = (event: 'cc:onFirstConsent' | 'cc:onChange', cookie: unknown = COOKIE) =>
  window.dispatchEvent(new CustomEvent(event, { detail: { cookie, changedCategories: [], changedServices: {} } }));

/** `null`: the browser has no sendBeacon. */
function transport(beacon: ((url: string, body: string) => boolean) | null = () => true) {
  const sendBeacon = beacon === null ? undefined : vi.fn(beacon);
  const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null, { status: 204 })));
  return { sendBeacon, fetch, navigator: { sendBeacon } as unknown as Navigator };
}

const sentBody = (call: unknown[] | undefined): ConsentReceipt => JSON.parse(String(call?.[1])) as ConsentReceipt;

let handles: { uninstall(): void }[] = [];
afterEach(() => {
  for (const handle of handles) handle.uninstall();
  handles = [];
});
const install = (settings: ReceiptSettings, t: ReturnType<typeof transport>) => {
  const handle = installConsentReceipts(settings, { window, navigator: t.navigator, fetch: t.fetch as unknown as typeof fetch, now: () => NOW });
  handles.push(handle);
  return handle;
};

describe('consentReceipt', () => {
  it('holds the consent id, the accepted and rejected purposes with their versions, the policy, the event and the time, and nothing else', () => {
    expect(consentReceipt('first', COOKIE, SETTINGS, NOW)).toStrictEqual({
      consentId: COOKIE.consentId,
      event: 'first',
      accepted: [{ purpose: 'analytics', version: 2 }],
      rejected: [{ purpose: 'media', version: 1 }],
      policyHash: SETTINGS.policyHash,
      revision: 3,
      timestamp: '2026-11-28T09:30:00.000Z',
    });
  });

  it('ignores the read-only category and categories the build does not know, and sorts by purpose id', () => {
    const receipt = consentReceipt('change', { consentId: 'x', categories: ['media', 'necessary', 'retired', 'analytics'] }, SETTINGS, NOW);
    expect(receipt?.accepted).toEqual([{ purpose: 'analytics', version: 2 }, { purpose: 'media', version: 1 }]);
    expect(receipt?.rejected).toEqual([]);
  });

  it('is null without a consent id, or for a cookie of the wrong shape', () => {
    expect(consentReceipt('first', { categories: [] }, SETTINGS, NOW)).toBeNull();
    expect(consentReceipt('first', { consentId: '', categories: [] }, SETTINGS, NOW)).toBeNull();
    expect(consentReceipt('first', null, SETTINGS, NOW)).toBeNull();
    // Categories that are not a list count as nothing accepted.
    expect(consentReceipt('first', { consentId: 'x', categories: 'analytics' }, SETTINGS, NOW)?.accepted).toEqual([]);
  });
});

describe('installConsentReceipts', () => {
  it("sends one receipt per decision with sendBeacon, on CookieConsent's first-consent and change events", () => {
    const t = transport();
    install(SETTINGS, t);
    decide('cc:onFirstConsent');
    expect(t.sendBeacon).toHaveBeenCalledTimes(1);
    expect(t.sendBeacon?.mock.calls[0]?.[0]).toBe('/consent-receipts');
    expect(sentBody(t.sendBeacon?.mock.calls[0])).toMatchObject({ event: 'first', consentId: COOKIE.consentId });

    decide('cc:onChange', { ...COOKIE, categories: ['necessary'] });
    expect(t.sendBeacon).toHaveBeenCalledTimes(2);
    expect(sentBody(t.sendBeacon?.mock.calls[1])).toMatchObject({ event: 'change', accepted: [], rejected: [{ purpose: 'analytics', version: 2 }, { purpose: 'media', version: 1 }] });
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it('sends the body as a string, so the beacon goes out as text/plain without a CORS preflight', () => {
    const t = transport();
    install(SETTINGS, t);
    decide('cc:onFirstConsent');
    expect(typeof t.sendBeacon?.mock.calls[0]?.[1]).toBe('string');
  });

  it('falls back to fetch with keepalive when there is no sendBeacon, or it refuses or throws', () => {
    for (const beacon of [null, () => false, () => { throw new TypeError('blocked'); }]) {
      const t = transport(beacon);
      const handle = install(SETTINGS, t);
      decide('cc:onFirstConsent');
      expect(t.fetch).toHaveBeenCalledTimes(1);
      const [url, init] = t.fetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('/consent-receipts');
      expect(init).toMatchObject({ method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
      expect(JSON.parse(String(init.body))).toMatchObject({ event: 'first' });
      handle.uninstall();
    }
  });

  it('never throws into the page, and swallows a failed request', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const rejecting = transport(null);
      rejecting.fetch.mockImplementation(() => Promise.reject(new TypeError('offline')));
      install(SETTINGS, rejecting);
      expect(() => decide('cc:onFirstConsent')).not.toThrow();

      const throwing = transport(() => false);
      throwing.fetch.mockImplementation(() => {
        throw new TypeError('no fetch');
      });
      expect(sendConsentReceipt('/r', consentReceipt('first', COOKIE, SETTINGS, NOW) as ConsentReceipt, { navigator: throwing.navigator, fetch: throwing.fetch as unknown as typeof fetch })).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('sends nothing for a decision without a consent id', () => {
    const t = transport();
    install(SETTINGS, t);
    decide('cc:onFirstConsent', { categories: ['necessary'] });
    window.dispatchEvent(new CustomEvent('cc:onChange'));
    expect(t.sendBeacon).not.toHaveBeenCalled();
    expect(t.fetch).not.toHaveBeenCalled();
  });

  it('installs once per window: a second install sends no second receipt', () => {
    const t = transport();
    install(SETTINGS, t);
    install(SETTINGS, t);
    decide('cc:onFirstConsent');
    expect(t.sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('stops listening once uninstalled, and can be installed again', () => {
    const t = transport();
    install(SETTINGS, t).uninstall();
    decide('cc:onFirstConsent');
    expect(t.sendBeacon).not.toHaveBeenCalled();
    install(SETTINGS, t);
    decide('cc:onFirstConsent');
    expect(t.sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a window, as when the generated module is imported on a server', () => {
    expect(() => installConsentReceipts(SETTINGS, { window: undefined }).uninstall()).not.toThrow();
  });
});
