import { describe, expect, it } from 'vitest';
import { compile, guardManifest, policySnapshot } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

describe('compile', () => {
  const files = compile(fixtureRegistry(), { revision: 2, noncePlaceholder: '{{NONCE}}' });

  it('returns every output keyed by filename', () => {
    expect(Object.keys(files).sort()).toEqual([
      'cookieconsent.config.gen.ts',
      'csp.json',
      'guard-manifest.json',
      'policy.json',
      'registry.gen.ts',
    ]);
  });

  it('writes outputs consistent with the individual functions', () => {
    const policy = JSON.parse(files['policy.json']) as { hash: string; policy: unknown };
    expect(policy.hash).toBe(policySnapshot(fixtureRegistry()).hash);
    expect(policySnapshot(policy.policy as never).hash).toBe(policy.hash);
    expect(JSON.parse(files['guard-manifest.json'])).toEqual(guardManifest(fixtureRegistry()));
    expect(JSON.parse(files['csp.json']).directives['script-src']).toContain("'nonce-{{NONCE}}'");
    expect(files['cookieconsent.config.gen.ts']).toContain('revision: 2,');
    expect(files['registry.gen.ts']).toContain('export type PurposeId');
  });

  it('is deterministic', () => {
    expect(compile(fixtureRegistry(), { revision: 2, noncePlaceholder: '{{NONCE}}' })).toEqual(files);
  });
});
