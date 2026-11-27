// @vitest-environment jsdom
import type { GuardManifest } from '@consent-kit/schema';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { renderInlineGuard } from './index.ts';

const manifest: GuardManifest = {
  cookies: [
    { id: 'consent-cookie', name: 'cc_cookie', categories: [] },
    { id: 'session', name: 'sid', categories: [] },
    { id: 'ga', pattern: '^_ga', categories: ['analytics'] },
  ],
  localStorage: [{ id: 'theme', name: 'theme', categories: [] }],
  sessionStorage: [],
  indexedDB: [],
  scripts: [{ id: 'own', name: '/', categories: [] }],
  iframes: [],
  endpoints: [],
};

describe('renderInlineGuard', () => {
  it('runs as the first inline script of a fresh document and blocks later writes', () => {
    const source = renderInlineGuard({ manifest, mode: 'enforce' });
    const dom = new JSDOM(
      `<!DOCTYPE html><html><head><script>${source}</script><script>
        document.cookie = 'tracker=1';
        document.cookie = 'sid=abc';
        document.cookie = '_ga=1';
        localStorage.setItem('junk', '1');
        localStorage.setItem('theme', 'dark');
        window.__ran = true;
      </script></head><body></body></html>`,
      { url: 'https://shop.example/', runScripts: 'dangerously' },
    );
    const win = dom.window as any;
    expect(win.__ran).toBe(true);
    expect(win.document.cookie).toBe('sid=abc');
    expect(win.localStorage.getItem('junk')).toBeNull();
    expect(win.localStorage.getItem('theme')).toBe('dark');
    win.close();
  });

  it('is self-contained: evaluates in a fresh window with nothing else in scope', () => {
    const dom = new JSDOM('<!DOCTYPE html>', { url: 'https://shop.example/', runScripts: 'outside-only' });
    const win = dom.window as any;
    win.eval(renderInlineGuard({ manifest, mode: 'record' }));
    win.eval(`document.cookie = 'tracker=1'; document.cookie = '_ga=1';`);
    expect(win.document.cookie).toBe('tracker=1');
    expect(win.__ck_observed.map((o: any) => [o.kind, o.key, o.artefact, o.reason, o.outcome])).toEqual([
      ['cookie', 'tracker', null, 'undeclared', 'allowed'],
      ['cookie', '_ga', 'ga', 'unconsented', 'blocked'],
    ]);
    win.close();
  });

  it('throw mode throws inside the page', () => {
    const dom = new JSDOM('<!DOCTYPE html>', { url: 'https://shop.example/', runScripts: 'outside-only' });
    const win = dom.window as any;
    win.eval(renderInlineGuard({ manifest, mode: 'throw' }));
    expect(() => win.eval(`document.cookie = 'tracker=1'`)).toThrowError(/name: "tracker"/);
    win.close();
  });

  it('with reportUrl, reports through the sendBeacon captured before patching', () => {
    const dom = new JSDOM('<!DOCTYPE html>', { url: 'https://shop.example/checkout?email=a@b.c', runScripts: 'outside-only' });
    const win = dom.window as any;
    const beacon = vi.fn(() => true);
    win.navigator.sendBeacon = beacon;
    win.eval(renderInlineGuard({ manifest, mode: 'enforce', reportUrl: 'https://shop.example/__ck/report', observeNetwork: true }));
    expect(win.navigator.sendBeacon).not.toBe(beacon);
    win.eval(`localStorage.setItem('junk', '1')`);
    expect(win.localStorage.getItem('junk')).toBeNull();
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, body] = beacon.mock.calls[0] as unknown as [string, string];
    expect(url).toBe('https://shop.example/__ck/report');
    expect(JSON.parse(body)).toEqual({
      v: 1,
      path: '/checkout', // no query string: it can carry personal data
      observation: expect.objectContaining({ kind: 'localStorage', key: 'junk', reason: 'undeclared', outcome: 'blocked' }),
    });
    win.close();
  });

  it('is safe to inline: no script-closing sequences, even from manifest data', () => {
    const hostile: GuardManifest = {
      ...manifest,
      cookies: [{ id: '</script><script>alert(1)</script>\u2028', name: '<!--x', categories: [] }],
    };
    const source = renderInlineGuard({ manifest: hostile, mode: 'enforce' });
    expect(source).not.toMatch(/<\/script/i);
    expect(source).not.toContain('<!--');
    expect(source).not.toContain('\u2028');
    const dom = new JSDOM('<!DOCTYPE html>', { url: 'https://shop.example/', runScripts: 'outside-only' });
    const win = dom.window as any;
    win.eval(source);
    win.eval(`document.cookie = '<!--x=1'; document.cookie = 'other=1'`);
    expect(win.document.cookie).toBe('<!--x=1');
    win.close();
  });

  it('contains no syntax newer than ES2019 and no toolchain helpers', () => {
    const source = renderInlineGuard({ manifest, mode: 'enforce' });
    expect(source).not.toMatch(/\?\.[a-zA-Z_$[(]/); // optional chaining
    expect(source).not.toContain('??');
    expect(source).not.toMatch(/__vite|__vi_|__name\(|cov_/);
    expect(source.length).toBeLessThan(12_000);
  });
});
