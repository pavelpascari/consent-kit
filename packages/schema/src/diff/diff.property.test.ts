import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type {
  Artefact,
  CollectionPoint,
  LocalizedText,
  Processor,
  Purpose,
  Registry,
} from '../types.ts';
import { diffRegistry, nextRevision } from './diff.ts';
import { CLASSIFICATIONS, isMaterial, severity, type Classification } from './model.ts';

// Small id pools so that two independently generated registries overlap most of the time.
const LOCALES = ['en', 'de', 'fr'];
const PURPOSE_IDS = ['analytics', 'contact', 'marketing', 'security'];
const PROCESSOR_IDS = ['plausible', 'mailer', 'cdn'];
const ARTEFACT_IDS = ['a1', 'a2', 'a3', 'a4', 'a5'];
const CATEGORIES = ['email', 'ip_address', 'usage_events', 'device_type'];

const text = fc.oneof(
  fc.constantFrom('We count visits.', 'we count visits', 'We count visits and clicks.', 'Kontakt'),
  fc.string({ maxLength: 12 }),
);
const localized: fc.Arbitrary<LocalizedText> = fc
  .uniqueArray(fc.constantFrom(...LOCALES), { minLength: 1 })
  .chain((locales) => fc.record(Object.fromEntries(locales.map((locale) => [locale, text]))));
const days = fc.constantFrom(1, 7, 30, 90, 365);
const cookieDuration = fc.oneof(fc.constant('session'), days.map((n) => `${n}d`));
const retention = fc.oneof(
  cookieDuration,
  fc.constant('until-withdrawn'),
  fc.tuple(days, fc.constantFrom('closed', 'signup')).map(([n, event]) => `${n}d-after-${event}`),
);
const subset = <T>(pool: T[], minLength = 0) => fc.uniqueArray(fc.constantFrom(...pool), { minLength });
const matcher = fc.oneof(
  fc.record({ exact: fc.constantFrom('_visit', '_ga', 'draft') }),
  fc.record({ pattern: fc.constantFrom('^_', '^_ga', '^draft$') }),
);

const purposeFor = (id: string): fc.Arbitrary<Purpose> =>
  fc.record(
    {
      id: fc.constant(id),
      version: fc.integer({ min: 1, max: 4 }),
      basis: fc.constantFrom('consent', 'contract', 'legitimate_interest', 'legal_obligation'),
      title: localized,
      description: localized,
      dataCategories: subset(CATEGORIES),
      retention,
      default: fc.constantFrom('denied', 'granted'),
    },
    { requiredKeys: ['id', 'version', 'basis', 'title', 'description', 'dataCategories', 'retention'] },
  );

const processorFor = (id: string): fc.Arbitrary<Processor> =>
  fc.record(
    {
      id: fc.constant(id),
      name: fc.constantFrom('Acme', 'Acme Inc', 'Acme Inc.', 'Other GmbH'),
      legalEntity: fc.constantFrom('Acme Incorporated', 'acme incorporated'),
      country: fc.constantFrom('DE', 'EE', 'US'),
      firstParty: fc.boolean(),
      transferMechanism: fc.constantFrom('adequacy', 'scc', 'dpf', 'bcr'),
      dpaUrl: fc.constantFrom('https://a.example/dpa', 'https://b.example/dpa'),
    },
    { requiredKeys: ['id', 'name', 'country'] },
  );

const artefactFor = (id: string): fc.Arbitrary<Artefact> => {
  const base = {
    id: fc.constant(id),
    purposes: subset(PURPOSE_IDS, 1),
    processor: fc.constantFrom(...PROCESSOR_IDS),
    description: localized,
  };
  const url = fc.constantFrom('https://a.example/x', 'https://b.example/y', '/local.js');
  const optional = { requiredKeys: ['id', 'kind', 'purposes'] as never[] };
  return fc.oneof(
    fc.record({ ...base, kind: fc.constant('script' as const), src: url }, { requiredKeys: [...optional.requiredKeys, 'src' as never] }),
    fc.record({ ...base, kind: fc.constant('iframe' as const), src: url }, { requiredKeys: [...optional.requiredKeys, 'src' as never] }),
    fc.record({ ...base, kind: fc.constant('pixel' as const), url }, { requiredKeys: [...optional.requiredKeys, 'url' as never] }),
    fc.record({ ...base, kind: fc.constant('endpoint' as const), url }, { requiredKeys: [...optional.requiredKeys, 'url' as never] }),
    fc
      .tuple(
        fc.record(
          {
            ...base,
            kind: fc.constant('cookie' as const),
            duration: cookieDuration,
            domain: fc.constantFrom('.example.com', 'app.example.com'),
            sameSite: fc.constantFrom('Strict' as const, 'Lax' as const, 'None' as const),
            secure: fc.boolean(),
            httpOnly: fc.boolean(),
          },
          { requiredKeys: [...optional.requiredKeys, 'duration' as never] },
        ),
        matcher,
      )
      .map(([cookie, m]) => ('exact' in m ? { ...cookie, name: m.exact } : { ...cookie, pattern: m.pattern })),
    fc
      .tuple(
        fc.record(
          { ...base, kind: fc.constant('storage' as const), area: fc.constantFrom('local' as const, 'session' as const, 'indexeddb' as const) },
          { requiredKeys: [...optional.requiredKeys, 'area' as never] },
        ),
        matcher,
      )
      .map(([storage, m]) => ('exact' in m ? { ...storage, key: m.exact } : { ...storage, pattern: m.pattern })),
  ) as fc.Arbitrary<Artefact>;
};

const collectionPointFor = (id: string): fc.Arbitrary<CollectionPoint> =>
  fc.record(
    {
      id: fc.constant(id),
      description: fc.constantFrom('Contact form', 'contact form', 'Footer form'),
      fields: subset(['email', 'name', 'message']).chain((names) =>
        fc.tuple(
          ...names.map((name) =>
            fc.record(
              {
                name: fc.constant(name),
                purpose: fc.constantFrom(...PURPOSE_IDS),
                required: fc.boolean(),
                notice: localized,
              },
              { requiredKeys: ['name', 'purpose'] },
            ),
          ),
        ),
      ),
    },
    { requiredKeys: ['id', 'fields'] },
  );

/** One entity per id drawn from `pool`, in arbitrary order. */
const entities = <T>(pool: string[], make: (id: string) => fc.Arbitrary<T>): fc.Arbitrary<T[]> =>
  subset(pool).chain((ids) => fc.tuple(...ids.map(make)));

const registry: fc.Arbitrary<Registry> = fc.record({
  version: fc.constant(1 as const),
  controller: fc.record(
    {
      name: fc.constantFrom('Example GmbH', 'Example AG'),
      contact: fc.constantFrom('privacy@example.com', 'dpo@example.com'),
      address: fc.constantFrom('Hauptstr. 1', 'Nebenstr. 2'),
    },
    { requiredKeys: ['name', 'contact'] },
  ),
  locales: subset(LOCALES, 1),
  defaultLocale: fc.constantFrom(...LOCALES),
  purposes: entities(PURPOSE_IDS, purposeFor),
  processors: entities(PROCESSOR_IDS, processorFor),
  artefacts: entities(ARTEFACT_IDS, artefactFor),
  collectionPoints: entities(['contact_form', 'signup'], collectionPointFor),
});

/**
 * Returns a copy of `source` with things taken away and nothing else touched. `keep()` decides
 * item by item; once the generated decisions are used up it keeps everything.
 */
function withRemovals(source: Registry, decisions: boolean[]): Registry {
  let cursor = 0;
  const keep = (): boolean => decisions[cursor++] ?? true;
  const pick = <T>(items: T[]): T[] => items.filter(keep);
  const pickLocales = (value: LocalizedText | undefined): LocalizedText | undefined =>
    value && Object.fromEntries(Object.entries(value).filter(keep));
  const defined = <T extends object>(value: T): T =>
    Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

  return {
    ...source,
    locales: pick(source.locales),
    purposes: pick(source.purposes).map((purpose) => ({
      ...purpose,
      title: pickLocales(purpose.title)!,
      description: pickLocales(purpose.description)!,
      dataCategories: pick(purpose.dataCategories),
    })),
    processors: pick(source.processors),
    artefacts: pick(source.artefacts).map((artefact) =>
      defined({
        ...artefact,
        purposes: pick(artefact.purposes),
        processor: keep() ? artefact.processor : undefined,
        description: pickLocales(artefact.description),
      }),
    ),
    collectionPoints: pick(source.collectionPoints).map((point) => ({
      ...point,
      fields: pick(point.fields).map((entry) => defined({ ...entry, notice: pickLocales(entry.notice) })),
    })),
  };
}

/** Enough keep/remove decisions to reach every item of the largest generated registry. */
const decisions = fc.array(fc.boolean(), { minLength: 150, maxLength: 150 });

const classification = fc.constantFrom<Classification>(...CLASSIFICATIONS);

describe('diffRegistry properties', () => {
  it('a registry does not differ from itself', () => {
    fc.assert(
      fc.property(registry, (r) => {
        const diff = diffRegistry(r, structuredClone(r));
        expect(diff.changes).toEqual([]);
        expect(diff.versionIssues).toEqual([]);
        expect(diff).toMatchObject({ reconsentRequired: false, blocked: false });
        expect(nextRevision(3, diff)).toBe(3);
      }),
    );
  });

  it('pure removals never yield a material change', () => {
    fc.assert(
      fc.property(registry, decisions, (r, removals) => {
        const diff = diffRegistry(r, withRemovals(r, removals));
        expect(diff.changes.filter((change) => isMaterial(change.classification))).toEqual([]);
        expect(diff).toMatchObject({
          purposesNeedingBump: [],
          missingVersionBumps: [],
          reconsentRequired: false,
          blocked: false,
        });
      }),
    );
  });

  it('a difference is seen from both directions', () => {
    fc.assert(
      fc.property(registry, decisions, (r, removals) => {
        const smaller = withRemovals(r, removals);
        const forward = diffRegistry(smaller, r);
        expect(forward.changes.length > 0).toBe(diffRegistry(r, smaller).changes.length > 0);
      }),
    );
  });

  it('change keys are unique and the result is deterministic', () => {
    fc.assert(
      fc.property(registry, registry, (previous, next) => {
        const diff = diffRegistry(previous, next);
        const keys = diff.changes.map((change) => change.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(diffRegistry(structuredClone(previous), structuredClone(next))).toEqual(diff);
      }),
    );
  });

  it('the summary follows from the changes', () => {
    fc.assert(
      fc.property(registry, registry, (previous, next) => {
        const diff = diffRegistry(previous, next);
        const material = diff.changes.flatMap((change) =>
          change.affectedPurposes.filter((p) => isMaterial(p.classification)),
        );
        expect(diff.reconsentRequired).toBe(material.some((p) => p.consent));
        expect(diff.blocked).toBe(diff.changes.some((change) => change.classification === 'needs_review'));

        const inBoth = new Set(previous.purposes.map((p) => p.id).filter((id) => next.purposes.some((p) => p.id === id)));
        const expected = [...new Set(material.map((p) => p.id))].filter((id) => inBoth.has(id)).sort();
        expect(diff.purposesNeedingBump).toEqual(expected);
        for (const id of diff.missingVersionBumps) expect(diff.purposesNeedingBump).toContain(id);
        for (const id of diff.unnecessaryBumps) expect(diff.purposesNeedingBump).not.toContain(id);

        for (const change of diff.changes) {
          const strictestAffected = Math.max(-1, ...change.affectedPurposes.map((p) => severity(p.classification)));
          if (change.affectedPurposes.length > 0) expect(severity(change.classification)).toBe(strictestAffected);
          for (const p of change.affectedPurposes) {
            expect(p.consequence === 'reconsent').toBe(p.consent && p.classification === 'material');
            expect(p.consequence === 'notice_update').toBe(!p.consent && p.classification === 'material');
          }
        }
        expect(nextRevision(5, diff)).toBe(diff.reconsentRequired ? 6 : 5);
      }),
    );
  });

  it('an override can never lower a classification', () => {
    fc.assert(
      fc.property(registry, registry, fc.array(classification, { maxLength: 40 }), (previous, next, requested) => {
        const plain = diffRegistry(previous, next);
        const overrides = Object.fromEntries(
          plain.changes.flatMap((change, index) => {
            const value = requested[index];
            return value ? [[change.key, value] as const] : [];
          }),
        );
        const overridden = diffRegistry(previous, next, overrides);

        expect(overridden.changes.map((change) => change.key)).toEqual(plain.changes.map((change) => change.key));
        overridden.changes.forEach((change, index) => {
          const before = plain.changes[index]!;
          const asked = overrides[change.key];
          const expected = asked && severity(asked) > severity(before.classification) ? asked : before.classification;
          expect(change.classification).toBe(expected);
          expect(change.defaultClassification).toBe(before.classification);
          change.affectedPurposes.forEach((p, i) => {
            expect(severity(p.classification)).toBeGreaterThanOrEqual(severity(before.affectedPurposes[i]!.classification));
          });
        });

        const downgrades = plain.changes.filter((change) => {
          const asked = overrides[change.key];
          return asked !== undefined && severity(asked) < severity(change.classification);
        });
        expect(overridden.rejectedOverrides.map((r) => r.key).sort()).toEqual(downgrades.map((c) => c.key).sort());
        // Escalation can only add obligations.
        if (plain.reconsentRequired) expect(overridden.reconsentRequired).toBe(true);
        if (plain.blocked) expect(overridden.blocked).toBe(true);
        for (const id of plain.purposesNeedingBump) expect(overridden.purposesNeedingBump).toContain(id);
      }),
    );
  });
});
