import { createHash } from 'node:crypto';
import type { Registry } from '@consent-kit/schema';
import { compareStrings, sortById, sortedUnique } from './internal.ts';

export interface PolicySnapshot {
  /** The registry in canonical form: id-keyed lists sorted by id, set-like lists sorted, keys sorted. */
  policy: Registry;
  /** Lowercase hex SHA-256 of `canonicalJson(policy)`. */
  hash: string;
}

/**
 * JSON with recursively sorted object keys and no insignificant whitespace.
 * `undefined` properties are dropped; array order is preserved.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort(compareStrings)) {
      if (source[key] !== undefined) out[key] = sortKeys(source[key]);
    }
    return out;
  }
  return value;
}

/**
 * The Policy primitive: a canonical, content-hashed snapshot of the registry.
 *
 * Order-independent for everything whose order carries no meaning: the id-keyed
 * lists (purposes, processors, artefacts, collection points), fields within a
 * collection point (keyed by name), and the set-like lists (locales, an
 * artefact's purposes, a purpose's data categories, data subjects and
 * processors). The glossary maps are keyed objects, so their order never
 * counts. Any other change, including
 * a typo fix in a text, changes the hash.
 */
export function policySnapshot(registry: Registry): PolicySnapshot {
  const normalised: Registry = {
    ...registry,
    locales: sortedUnique(registry.locales),
    purposes: sortById(registry.purposes).map((p) => ({
      ...p,
      dataCategories: sortedUnique(p.dataCategories),
      ...(p.dataSubjects === undefined ? {} : { dataSubjects: sortedUnique(p.dataSubjects) }),
      ...(p.processors === undefined ? {} : { processors: sortedUnique(p.processors) }),
    })),
    processors: sortById(registry.processors),
    artefacts: sortById(registry.artefacts).map((a) => ({ ...a, purposes: sortedUnique(a.purposes) })),
    collectionPoints: sortById(registry.collectionPoints).map((c) => ({
      ...c,
      fields: [...c.fields].sort((a, b) => compareStrings(a.name, b.name)),
    })),
  };
  const json = canonicalJson(normalised);
  return {
    policy: JSON.parse(json) as Registry,
    hash: createHash('sha256').update(json, 'utf8').digest('hex'),
  };
}
