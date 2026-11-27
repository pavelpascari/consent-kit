import { describe, expect, it } from 'vitest';
import type { Registry } from '@consent-kit/schema';
import { canonicalJson, policySnapshot } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

function reverseKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reverseKeys) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)])) as T;
  }
  return value;
}

describe('policySnapshot', () => {
  it('returns a 64-char hex SHA-256 of the canonical JSON', () => {
    const { policy, hash } = policySnapshot(fixtureRegistry());
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(policySnapshot(policy).hash).toBe(hash);
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: undefined }] })).toBe('{"a":[{"d":1}],"b":1}');
  });

  it('is independent of key order and of the order of id-keyed and set-like lists', () => {
    const shuffled = reverseKeys(fixtureRegistry());
    shuffled.purposes.reverse();
    shuffled.processors.reverse();
    shuffled.artefacts.reverse();
    shuffled.collectionPoints.forEach((c) => c.fields.reverse());
    shuffled.locales.reverse();
    shuffled.artefacts.forEach((a) => a.purposes.reverse());
    shuffled.purposes.forEach((p) => p.dataCategories.reverse());
    const withSets = (registry: ReturnType<typeof fixtureRegistry>, order: (list: string[]) => string[]) => {
      registry.purposes[0]!.dataSubjects = order(['customers', 'visitors']);
      registry.purposes[0]!.processors = order(['acme-ads', 'plausible']);
      return registry;
    };
    expect(policySnapshot(withSets(fixtureRegistry(), (list) => list)).hash).toBe(policySnapshot(withSets(fixtureRegistry(), (list) => list.reverse())).hash);

    const a = policySnapshot(fixtureRegistry());
    const b = policySnapshot(shuffled);
    expect(b.hash).toBe(a.hash);
    expect(JSON.stringify(b.policy)).toBe(JSON.stringify(a.policy));
    expect(a.policy.artefacts.map((x) => x.id)).toEqual([...a.policy.artefacts.map((x) => x.id)].sort());
  });

  it('changes the hash on any content change and does not mutate its input', () => {
    const registry = fixtureRegistry();
    const before = JSON.stringify(registry);
    const base = policySnapshot(registry).hash;
    expect(JSON.stringify(registry)).toBe(before);

    const changed: Registry = fixtureRegistry();
    changed.purposes[1]!.description.en = 'Counts visits and clicks.';
    expect(policySnapshot(changed).hash).not.toBe(base);

    const switched: Registry = { ...fixtureRegistry(), defaultLocale: 'de' };
    expect(policySnapshot(switched).hash).not.toBe(base);
  });
});
