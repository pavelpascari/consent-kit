import { describe, expect, it } from 'vitest';
import { consentScriptTag } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

describe('consentScriptTag', () => {
  it('renders a consent-gated script as an inert CookieConsent-managed tag', () => {
    expect(consentScriptTag(fixtureRegistry(), 'plausible-script')).toBe(
      '<script type="text/plain" data-category="analytics" data-service="plausible" data-src="https://plausible.io/js/script.js"></script>',
    );
  });

  it('omits data-service when the script has no processor', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'own-stats', kind: 'script', src: '/js/stats.js', purposes: ['analytics'] });
    expect(consentScriptTag(registry, 'own-stats')).toBe(
      '<script type="text/plain" data-category="analytics" data-src="/js/stats.js"></script>',
    );
  });

  it('renders a script without consent purposes as a normal executable tag', () => {
    expect(consentScriptTag(fixtureRegistry(), 'app-script')).toBe('<script src="/js/app.js"></script>');
  });

  it('escapes attribute values', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({
      id: 'odd',
      kind: 'script',
      src: 'https://cdn.example/a.js?x=1&y="><script>alert(1)</script>',
      purposes: ['analytics'],
    });
    const html = consentScriptTag(registry, 'odd');
    expect(html).toContain('data-src="https://cdn.example/a.js?x=1&amp;y=&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(html.match(/<script/g)).toHaveLength(1);
  });

  it('throws for unknown ids and non-script artefacts', () => {
    expect(() => consentScriptTag(fixtureRegistry(), 'plausbile-script')).toThrow(/no artefact/);
    expect(() => consentScriptTag(fixtureRegistry(), 'stats-cookie')).toThrow(/is a cookie, not a script/);
  });

  it('throws for a script bound to several consent purposes rather than gating on only one', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'both', kind: 'script', src: '/js/both.js', purposes: ['analytics', 'marketing'] });
    expect(() => consentScriptTag(registry, 'both')).toThrow(/several consent purposes \(analytics, marketing\)/);
  });
});
