import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

describe('contentSecurityPolicy', () => {
  it("lists 'self' plus declared origins per artefact kind", () => {
    const { directives, header } = contentSecurityPolicy(fixtureRegistry());
    expect(directives).toEqual({
      'script-src': ["'self'", 'https://plausible.io'],
      'frame-src': ["'self'", 'https://maps.example.org'],
      'connect-src': ["'self'", 'https://plausible.io'],
      'img-src': ["'self'", 'https://px.acme-ads.example'],
    });
    expect(header).toBe(
      "script-src 'self' https://plausible.io; frame-src 'self' https://maps.example.org; " +
        "connect-src 'self' https://plausible.io; img-src 'self' https://px.acme-ads.example",
    );
  });

  it('de-duplicates and sorts origins regardless of declaration order', () => {
    const registry = fixtureRegistry();
    registry.artefacts.push(
      { id: 'z', kind: 'script', src: 'https://zeta.example/a.js', purposes: ['analytics'] },
      { id: 'a', kind: 'script', src: '//alpha.example:8443/a.js', purposes: ['analytics'] },
      { id: 'p2', kind: 'script', src: 'https://plausible.io/js/other.js', purposes: ['analytics'] },
    );
    const expected = ["'self'", 'https://alpha.example:8443', 'https://plausible.io', 'https://zeta.example'];
    expect(contentSecurityPolicy(registry).directives['script-src']).toEqual(expected);
    registry.artefacts.reverse();
    expect(contentSecurityPolicy(registry).directives['script-src']).toEqual(expected);
  });

  it('adds a nonce placeholder to script-src only', () => {
    const { directives, header } = contentSecurityPolicy(fixtureRegistry(), { noncePlaceholder: '{{CSP_NONCE}}' });
    expect(directives['script-src']).toEqual(["'self'", "'nonce-{{CSP_NONCE}}'", 'https://plausible.io']);
    expect(directives['frame-src']).toEqual(["'self'", 'https://maps.example.org']);
    expect(header).toContain("script-src 'self' 'nonce-{{CSP_NONCE}}' https://plausible.io;");
  });

  it('rejects placeholders and URLs that could inject into the header', () => {
    expect(() => contentSecurityPolicy(fixtureRegistry(), { noncePlaceholder: "x'; script-src *" })).toThrow(/placeholder/);
    const registry = fixtureRegistry();
    registry.artefacts.push({ id: 'bad', kind: 'pixel', url: 'data:image/gif;base64,AAAA', purposes: ['marketing'] });
    expect(() => contentSecurityPolicy(registry)).toThrow(/no network origin/);
  });

  it("is just 'self' for a registry without third-party artefacts", () => {
    const registry = { ...fixtureRegistry(), artefacts: [] };
    expect(contentSecurityPolicy(registry).header).toBe("script-src 'self'; frame-src 'self'; connect-src 'self'; img-src 'self'");
  });
  it('allows inline scripts by SHA-256 hash in script-src only', () => {
    const hash = 'n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg=';
    const csp = contentSecurityPolicy(fixtureRegistry(), { inlineScriptHashes: [hash] });
    expect(csp.directives['script-src'][1]).toBe(`'sha256-${hash}'`);
    expect(csp.directives['frame-src'].join(' ')).not.toContain('sha256');
  });

  it('rejects a malformed script hash', () => {
    expect(() => contentSecurityPolicy(fixtureRegistry(), { inlineScriptHashes: ["x' 'unsafe-inline"] })).toThrow(/script hash/);
  });
});
