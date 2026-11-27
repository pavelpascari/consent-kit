import { describe, expect, it } from 'vitest';
import type { CookieConsentConfig } from 'vanilla-cookieconsent';
import { cookieConsentConfig, renderCookieConsentModule, UI_STRINGS } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

const config = cookieConsentConfig(fixtureRegistry(), { revision: 3 });

describe('cookieConsentConfig', () => {
  it('is assignable to the installed CookieConsentConfig and carries the top-level options', () => {
    const typed: CookieConsentConfig = config;
    expect(typed.revision).toBe(3);
    expect(typed.mode).toBe('opt-in');
    expect(typed.respectGpc).toBe(true);
    expect(typed.guiOptions?.consentModal?.equalWeightButtons).toBe(true);
    expect(typed.guiOptions?.preferencesModal?.equalWeightButtons).toBe(true);
  });

  it('rejects an invalid revision', () => {
    expect(() => cookieConsentConfig(fixtureRegistry(), { revision: 1.5 })).toThrow(/revision/);
    expect(() => cookieConsentConfig(fixtureRegistry(), { revision: -1 })).toThrow(/revision/);
  });

  it('creates a read-only necessary category and one opt-in category per consent purpose', () => {
    expect(Object.keys(config.categories)).toEqual(['necessary', 'analytics', 'marketing']);
    expect(config.categories.necessary).toEqual({ enabled: true, readOnly: true });
    expect(config.categories.analytics).toMatchObject({ enabled: false, readOnly: false });
    expect(config.categories.essential).toBeUndefined();
  });

  it('reserves the "necessary" id', () => {
    const registry = fixtureRegistry();
    registry.purposes[1]!.id = 'necessary';
    expect(() => cookieConsentConfig(registry, { revision: 0 })).toThrow(/reserved/);
  });

  it('keys services by processor id, labelled with the (escaped) processor name', () => {
    expect(Object.keys(config.categories.analytics!.services!)).toEqual(['acme-ads', 'plausible']);
    expect(config.categories.analytics!.services!.plausible).toEqual({
      label: 'Plausible Insights OÜ',
      cookies: [{ name: /^_stats_/, domain: '.example.com' }],
    });
    expect(config.categories.marketing!.services!['acme-ads']).toEqual({
      label: 'Acme &lt;Ads&gt; &amp; Co',
      cookies: [{ name: '_ads' }, { name: '_shared' }],
    });
  });

  it('builds autoClear from cookie artefacts only: names as strings, patterns as RegExp', () => {
    const cookies = config.categories.analytics!.autoClear!.cookies;
    expect(cookies).toEqual([{ name: /^_stats_/, domain: '.example.com' }, { name: '_shared' }]);
    expect(cookies[0]!.name).toBeInstanceOf(RegExp);
    expect(config.categories.marketing!.autoClear!.cookies).toEqual([{ name: '_ads' }, { name: '_shared' }]);
  });

  it('lists an artefact bound to several consent purposes under each of them, never under necessary', () => {
    const sections = config.language.translations.en!.preferencesModal.sections;
    const names = (category: string) =>
      sections.find((s) => s.linkedCategory === category)!.cookieTable!.body.map((row) => row.name);
    expect(names('analytics')).toContain('_shared');
    expect(names('marketing')).toContain('_shared');
    expect(names('necessary')).not.toContain('_shared');
  });

  it('emits one translation per registry locale, with the registry default', () => {
    expect(config.language.default).toBe('en');
    expect(Object.keys(config.language.translations)).toEqual(['en', 'de']);
  });

  it('puts Accept and Reject on the first layer from the built-in string table', () => {
    const { en, de } = config.language.translations;
    expect(en!.consentModal).toMatchObject({ acceptAllBtn: 'Accept all', acceptNecessaryBtn: 'Reject all' });
    expect(de!.consentModal).toMatchObject({ acceptAllBtn: 'Alle akzeptieren', acceptNecessaryBtn: 'Alle ablehnen' });
    expect(de!.preferencesModal.savePreferencesBtn).toBe(UI_STRINGS.de.preferencesModal.savePreferencesBtn);
  });

  it('falls back to the base language, then English, for locales without built-in strings', () => {
    const registry = fixtureRegistry();
    registry.locales = ['de-AT', 'fr'];
    registry.defaultLocale = 'de-AT';
    const { translations } = cookieConsentConfig(registry, { revision: 0 }).language;
    expect(translations['de-AT']!.consentModal.acceptAllBtn).toBe('Alle akzeptieren');
    expect(translations.fr!.consentModal.acceptAllBtn).toBe('Accept all');
  });

  it('builds a preferences section per category with a localized cookie table', () => {
    const sections = config.language.translations.de!.preferencesModal.sections;
    expect(sections.map((s) => s.linkedCategory)).toEqual(['necessary', 'analytics', 'marketing']);

    const analytics = sections[1]!;
    expect(analytics.title).toBe('Statistik');
    expect(analytics.description).toBe('Zählt Besuche.');
    expect(analytics.cookieTable!.headers).toEqual({ name: 'Name', provider: 'Anbieter', duration: 'Dauer', purpose: 'Zweck' });
    expect(analytics.cookieTable!.body).toEqual([
      { name: '^_stats_', provider: 'Plausible Insights OÜ', duration: '365 Tage', purpose: 'Unterscheidet Besuche.' },
      { name: '_shared', provider: 'Acme &lt;Ads&gt; &amp; Co', duration: '30 Tage', purpose: 'Marketing, Statistik, Betrieb der Website' },
      { name: '^stats: (sessionStorage)', provider: 'Plausible Insights OÜ', duration: 'Sitzung', purpose: 'Statistik' },
    ]);
    expect(sections[2]!.cookieTable!.body[0]).toMatchObject({ name: '_ads', duration: '1 Tag' });
  });

  it('lists non-consent cookies and storage, plus the undeclared cc_cookie, in the necessary section', () => {
    const necessary = config.language.translations.en!.preferencesModal.sections[0]!;
    expect(necessary.title).toBe('Strictly necessary');
    expect(necessary.cookieTable!.body).toEqual([
      { name: 'sid', provider: 'Example GmbH', duration: 'Session', purpose: 'Running the site' },
      { name: 'theme (localStorage)', provider: 'Example GmbH', duration: 'Until deleted', purpose: 'Running the site' },
      { name: 'offline (IndexedDB)', provider: 'Example GmbH', duration: 'Until deleted', purpose: 'Running the site' },
      { name: 'cc_cookie', provider: 'Example GmbH', duration: '182 days', purpose: 'Stores your privacy choices.' },
    ]);
  });

  it('shows the declared lifetime of a storage entry', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      { id: 'draft', kind: 'storage', area: 'local', key: 'draft', duration: '30d', purposes: ['essential'] },
      { id: 'pinned', kind: 'storage', area: 'session', key: 'pinned', duration: 'persistent', purposes: ['essential'] },
    );
    const rows = cookieConsentConfig(registry, { revision: 1 }).language.translations.en!.preferencesModal.sections[0]!.cookieTable!.body;
    expect(rows).toContainEqual({ name: 'draft (localStorage)', provider: 'Example GmbH', duration: '30 days', purpose: 'Running the site' });
    expect(rows).toContainEqual({ name: 'pinned (sessionStorage)', provider: 'Example GmbH', duration: 'Until deleted', purpose: 'Running the site' });
  });

  it('does not add the built-in cc_cookie row when the registry declares it', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'consent-cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', purposes: ['essential'] });
    const body = cookieConsentConfig(registry, { revision: 0 }).language.translations.en!.preferencesModal.sections[0]!.cookieTable!.body;
    expect(body.filter((row) => row.name === 'cc_cookie')).toHaveLength(1);
    expect(body.at(-1)).toMatchObject({ name: 'cc_cookie', purpose: 'Running the site' });
  });

  it('survives JSON for everything except RegExp (no functions, no undefined)', () => {
    const walk = (value: unknown): void => {
      if (value instanceof RegExp) return;
      expect(['string', 'number', 'boolean', 'object']).toContain(typeof value);
      if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(config);
  });
});

describe('renderCookieConsentModule', () => {
  const evaluate = (source: string): unknown =>
    new Function(
      source.replace('export const cookieConsentConfig =', 'const cookieConsentConfig =').replace('export default', 'return'),
    )();

  it('emits a typed module with RegExp literals intact', () => {
    const source = renderCookieConsentModule(config);
    expect(source).toContain("import type { CookieConsentConfig } from 'vanilla-cookieconsent';");
    expect(source).toContain('export const cookieConsentConfig: CookieConsentConfig = {');
    expect(source).toContain('export default cookieConsentConfig;');
    expect(source).toContain('name: /^_stats_/,');
    expect(source).toContain('"acme-ads": {');
    expect(source).toContain('respectGpc: true,');
  });

  it('round-trips: evaluating the plain-JS module yields an equal config', () => {
    const source = renderCookieConsentModule(config, { typescript: false });
    expect(source).not.toContain('import type');
    expect(evaluate(source)).toEqual(config);
  });

  it('keeps RegExp flags and escapes awkward strings', () => {
    const tricky = {
      categories: { a: { autoClear: { cookies: [{ name: /^a\/b$/i }] } } },
      language: { default: 'en', translations: { en: 'line\u2028sep "quoted" </script> ${x} `tick`' } },
    } satisfies CookieConsentConfig;
    const source = renderCookieConsentModule(tricky, { typescript: false });
    expect(source).toContain('/^a\\/b$/i');
    expect(source).not.toContain('\u2028');
    expect(evaluate(source)).toEqual(tricky);
  });

  it('throws on values that cannot be written as literals', () => {
    const withCallback: CookieConsentConfig = { ...config, onConsent: () => {} };
    expect(() => renderCookieConsentModule(withCallback)).toThrow(/config\.onConsent/);
  });
});
