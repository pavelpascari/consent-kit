import { describe, expect, it } from 'vitest';
import { consentEmbed } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

describe('consentEmbed', () => {
  it('renders a consent-gated iframe artefact as an inert placeholder carrying category, service and src', () => {
    expect(consentEmbed(fixtureRegistry(), 'map-embed')).toBe(
      '<div data-ck-embed data-category="marketing" data-service="acme-ads" data-src="https://maps.example.org/embed/v1"></div>',
    );
  });

  it('adds the title, and puts the placeholder content inside as given', () => {
    expect(consentEmbed(fixtureRegistry(), 'map-embed', { title: 'Map of "our" office', placeholder: '<p>Map by <b>Acme</b></p>' })).toBe(
      '<div data-ck-embed data-category="marketing" data-service="acme-ads" data-src="https://maps.example.org/embed/v1" data-title="Map of &quot;our&quot; office"><p>Map by <b>Acme</b></p></div>',
    );
  });

  it('omits data-service when the iframe has no processor', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'own-embed', kind: 'iframe', src: '/widgets/poll', purposes: ['analytics'] });
    expect(consentEmbed(registry, 'own-embed')).toBe('<div data-ck-embed data-category="analytics" data-src="/widgets/poll"></div>');
  });

  it('renders an iframe without consent purposes as a normal iframe', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'help-embed', kind: 'iframe', src: 'https://help.example.org/widget', purposes: ['essential'] });
    expect(consentEmbed(registry, 'help-embed', { title: 'Help' })).toBe('<iframe src="https://help.example.org/widget" title="Help"></iframe>');
    expect(consentEmbed(registry, 'help-embed')).toBe('<iframe src="https://help.example.org/widget"></iframe>');
  });

  it('accepts a concrete src under the declared prefix, and nothing else', () => {
    const registry = fixtureRegistry();
    expect(consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v1/place?q=Berlin&z=3' })).toContain(
      'data-src="https://maps.example.org/embed/v1/place?q=Berlin&amp;z=3"',
    );
    expect(() => consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/other' })).toThrow(/is not under the declared src/);
    expect(() => consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org.evil.test/embed/v1/x' })).toThrow(/is not under the declared src/);
    expect(() => consentEmbed(registry, 'map-embed', { src: 'javascript:alert(1)' })).toThrow(/is not under the declared src/);
    // Whole path segments: the declared src is https://maps.example.org/embed/v1.
    expect(() => consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v10/x' })).toThrow(/is not under the declared src/);
    expect(() => consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v1-evil' })).toThrow(/is not under the declared src/);
    expect(() => consentEmbed(registry, 'map-embed', { src: '/\\maps.example.org/embed/v1/x' })).toThrow(/is not under the declared src/);
    expect(consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v1' })).toContain('data-src="https://maps.example.org/embed/v1"');
    expect(consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v1/place' })).toContain('/embed/v1/place');
    expect(consentEmbed(registry, 'map-embed', { src: 'https://maps.example.org/embed/v1?q=berlin' })).toContain('?q=berlin');
  });

  it('escapes attribute values', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'odd', kind: 'iframe', src: 'https://e.example/x?a=1&b="><script>', purposes: ['analytics'] });
    const html = consentEmbed(registry, 'odd');
    expect(html).toContain('data-src="https://e.example/x?a=1&amp;b=&quot;&gt;&lt;script&gt;"');
    expect(html).not.toContain('<script');
  });

  it('throws for unknown ids, non-iframe artefacts and iframes bound to several consent purposes', () => {
    expect(() => consentEmbed(fixtureRegistry(), 'map-embde')).toThrow(/no artefact/);
    expect(() => consentEmbed(fixtureRegistry(), 'plausible-script')).toThrow(/is a script, not an iframe/);
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'both', kind: 'iframe', src: 'https://e.example/', purposes: ['analytics', 'marketing'] });
    expect(() => consentEmbed(registry, 'both')).toThrow(/several consent purposes \(analytics, marketing\)/);
  });
});
