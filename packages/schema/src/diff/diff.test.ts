import { describe, expect, it } from 'vitest';
import type { CookieArtefact, Registry, StorageArtefact } from '../types.ts';
import { diffRegistry, nextRevision } from './diff.ts';
import { baseRegistry, edited } from './fixtures.ts';
import {
  CHANGE_KINDS,
  CLASSIFICATIONS,
  type Change,
  type Overrides,
  type RegistryDiff,
} from './model.ts';

const diffOf = (edit: (registry: Registry) => void): RegistryDiff =>
  diffRegistry(baseRegistry(), edited(edit));

/** The single change an edit produces; fails when there are more or fewer. */
function only(diff: RegistryDiff): Change {
  expect(diff.changes.map((change) => change.key)).toHaveLength(1);
  return diff.changes[0]!;
}

const purpose = (registry: Registry, id: string) => registry.purposes.find((p) => p.id === id)!;
const artefact = <T>(registry: Registry, id: string) =>
  registry.artefacts.find((a) => a.id === id) as T;
const cookie = (registry: Registry) => artefact<CookieArtefact>(registry, 'visit_cookie');
const storage = (registry: Registry) => artefact<StorageArtefact>(registry, 'draft_key');

/** kind, classification and `purpose:consequence` pairs of a change, for compact assertions. */
const shape = (change: Change) => ({
  kind: change.kind,
  classification: change.classification,
  affects: change.affectedPurposes.map((p) => `${p.id}:${p.consequence}`),
});

describe('diffRegistry: identical registries', () => {
  it('reports nothing', () => {
    expect(diffRegistry(baseRegistry(), baseRegistry())).toEqual({
      changes: [],
      purposesNeedingBump: [],
      missingVersionBumps: [],
      unnecessaryBumps: [],
      versionIssues: [],
      reconsentRequired: false,
      blocked: false,
      rejectedOverrides: [],
    });
  });

  it('ignores reordering', () => {
    const diff = diffOf((r) => {
      r.purposes.reverse();
      r.artefacts.reverse();
      r.locales.reverse();
      purpose(r, 'analytics').dataCategories.reverse();
    });
    expect(diff.changes).toEqual([]);
  });

  it('does not mutate its inputs', () => {
    const previous = Object.freeze(baseRegistry());
    const next = edited((r) => r.purposes.pop());
    const snapshot = structuredClone(next);
    diffRegistry(previous, next);
    expect(next).toEqual(snapshot);
    expect(previous).toEqual(baseRegistry());
  });
});

describe('table row: new purpose', () => {
  it('consent purpose: material, re-consent', () => {
    const diff = diffOf((r) =>
      r.purposes.push({
        id: 'marketing',
        version: 1,
        basis: 'consent',
        title: { en: 'Marketing', de: 'Marketing' },
        description: { en: 'We show you our own offers.', de: 'Wir zeigen Ihnen eigene Angebote.' },
        dataCategories: ['email'],
        retention: 'until-withdrawn',
      }),
    );
    const change = only(diff);
    expect(shape(change)).toEqual({
      kind: 'purpose.added',
      classification: 'material',
      affects: ['marketing:reconsent'],
    });
    expect(change.path).toBe('purposes.marketing');
    expect(change.before).toBeUndefined();
    expect(diff.reconsentRequired).toBe(true);
    // A new purpose has no previous version to bump from.
    expect(diff.purposesNeedingBump).toEqual([]);
    expect(diff.versionIssues).toEqual([]);
  });

  it('non-consent purpose: material, notice update, no re-consent', () => {
    const diff = diffOf((r) =>
      r.purposes.push({
        id: 'security',
        version: 1,
        basis: 'legitimate_interest',
        title: { en: 'Security', de: 'Sicherheit' },
        description: { en: 'We block abusive requests.', de: 'Wir blockieren missbräuchliche Anfragen.' },
        dataCategories: ['ip_address'],
        retention: '7d',
      }),
    );
    expect(shape(only(diff))).toEqual({
      kind: 'purpose.added',
      classification: 'material',
      affects: ['security:notice_update'],
    });
    expect(diff.reconsentRequired).toBe(false);
  });

  it('warns when a new purpose does not start at version 1', () => {
    const diff = diffOf((r) => r.purposes.push({ ...purpose(r, 'contact'), id: 'support', version: 4 }));
    expect(diff.versionIssues).toMatchObject([
      { purposeId: 'support', code: 'initial_version_not_one', severity: 'warning', nextVersion: 4 },
    ]);
  });

  it('a renamed id is a removal plus a material addition', () => {
    const diff = diffOf((r) => {
      purpose(r, 'contact').id = 'enquiries';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'purpose.added', classification: 'material', affects: ['enquiries:notice_update'] },
      { kind: 'purpose.removed', classification: 'not_material', affects: ['contact:changelog'] },
    ]);
  });
});

describe('table row: new data category', () => {
  it('data category added to a consent purpose', () => {
    const diff = diffOf((r) => purpose(r, 'analytics').dataCategories.push('device_type'));
    const change = only(diff);
    expect(shape(change)).toEqual({
      kind: 'purpose.data_category_added',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(change.path).toBe('purposes.analytics.dataCategories.device_type');
    expect(change.after).toBe('device_type');
  });

  it('data category added to a non-consent purpose', () => {
    expect(shape(only(diffOf((r) => purpose(r, 'contact').dataCategories.push('phone'))))).toEqual({
      kind: 'purpose.data_category_added',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
  });

  it('new artefact affects its purposes', () => {
    const diff = diffOf((r) =>
      r.artefacts.push({ id: 'pref', kind: 'storage', area: 'local', key: 'pref', purposes: ['analytics', 'contact'] }),
    );
    expect(shape(only(diff))).toEqual({
      kind: 'artefact.added',
      classification: 'material',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
  });

  it('new purpose bound to an existing artefact affects only that purpose', () => {
    const diff = diffOf((r) => storage(r).purposes.push('analytics'));
    const change = only(diff);
    expect(shape(change)).toEqual({
      kind: 'artefact.purpose_added',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(change.path).toBe('artefacts.draft_key.purposes.analytics');
  });

  it('new collection field', () => {
    const diff = diffOf((r) => r.collectionPoints[0]!.fields.push({ name: 'phone', purpose: 'contact' }));
    const change = only(diff);
    expect(shape(change)).toEqual({
      kind: 'collection_field.added',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(change.path).toBe('collectionPoints.contact_form.fields.phone');
  });

  it('new collection point affects the purposes of its fields', () => {
    const diff = diffOf((r) =>
      r.collectionPoints.push({
        id: 'newsletter',
        fields: [
          { name: 'email', purpose: 'analytics' },
          { name: 'name', purpose: 'contact' },
        ],
      }),
    );
    expect(shape(only(diff))).toEqual({
      kind: 'collection_point.added',
      classification: 'material',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
  });

  it('field moved to another purpose: material for the new one, changelog for the old', () => {
    const diff = diffOf((r) => {
      r.collectionPoints[0]!.fields[0]!.purpose = 'analytics';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'collection_field.purpose_changed', classification: 'material', affects: ['analytics:reconsent'] },
      { kind: 'collection_field.purpose_dropped', classification: 'not_material', affects: ['contact:changelog'] },
    ]);
    expect(new Set(diff.changes.map((change) => change.key)).size).toBe(2);
  });

  it('optional field made required is material; the reverse is not', () => {
    const optional = edited((r) => {
      r.collectionPoints[0]!.fields[0]!.required = false;
    });
    expect(only(diffRegistry(optional, baseRegistry())).kind).toBe('collection_field.made_required');
    expect(shape(only(diffRegistry(baseRegistry(), optional)))).toMatchObject({
      kind: 'collection_field.made_optional',
      classification: 'not_material',
    });
  });

  it.each([
    ['script', 'plausible_script', 'src'],
    ['iframe', 'map_embed', 'src'],
    ['pixel', 'open_pixel', 'url'],
    ['endpoint', 'mail_api', 'url'],
  ])('%s pointing somewhere else is material', (_kind, id, key) => {
    const change = only(
      diffOf((r) => {
        artefact<Record<string, string>>(r, id)[key] = 'https://elsewhere.example/x';
      }),
    );
    expect(change.kind).toBe('artefact.target_changed');
    expect(change.classification).toBe('material');
    expect(change.path).toBe(`artefacts.${id}.${key}`);
  });

  it('artefact changing kind under the same id is material', () => {
    const diff = diffOf((r) => {
      const index = r.artefacts.findIndex((a) => a.id === 'open_pixel');
      r.artefacts[index] = { id: 'open_pixel', kind: 'script', purposes: ['analytics'], processor: 'plausible', src: '/px.js' };
    });
    expect(shape(only(diff))).toMatchObject({ kind: 'artefact.kind_changed', classification: 'material' });
  });
});

describe('cookie and storage matchers', () => {
  it('name to pattern is broader: material', () => {
    const change = only(
      diffOf((r) => {
        delete cookie(r).name;
        cookie(r).pattern = '^_visit';
      }),
    );
    expect(shape(change)).toEqual({
      kind: 'cookie.matcher_broadened',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(change.before).toEqual({ name: '_visit', pattern: undefined });
    expect(change.after).toEqual({ name: undefined, pattern: '^_visit' });
  });

  const withPattern = (pattern: string) =>
    edited((r) => {
      delete cookie(r).name;
      cookie(r).pattern = pattern;
    });

  it('pattern to a name it matched is narrower: not material', () => {
    expect(shape(only(diffRegistry(withPattern('^_vis'), baseRegistry())))).toMatchObject({
      kind: 'cookie.matcher_narrowed',
      classification: 'not_material',
    });
  });

  it('pattern to a name it did not match is material', () => {
    expect(only(diffRegistry(withPattern('^_ga_'), baseRegistry())).kind).toBe('cookie.matcher_changed');
  });

  it('an unparseable old pattern proves nothing', () => {
    expect(only(diffRegistry(withPattern('('), baseRegistry())).kind).toBe('cookie.matcher_changed');
  });

  it('different name, different pattern: material', () => {
    expect(only(diffOf((r) => { cookie(r).name = '_other'; })).kind).toBe('cookie.matcher_changed');
    expect(only(diffRegistry(withPattern('^_a'), withPattern('^_'))).kind).toBe('cookie.matcher_changed');
  });

  it('storage key to pattern is broader; another area is material', () => {
    const diff = diffOf((r) => {
      delete storage(r).key;
      storage(r).pattern = '^contact-';
      storage(r).area = 'session';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'storage.area_changed', classification: 'material', affects: ['contact:notice_update'] },
      { kind: 'storage.matcher_broadened', classification: 'material', affects: ['contact:notice_update'] },
    ]);
  });

  it('cookie attributes: only provable tightening is not material', () => {
    const kinds = (edit: (c: CookieArtefact) => void) =>
      diffOf((r) => edit(cookie(r))).changes.map((c) => `${c.path.split('.').pop()}:${c.kind}`);
    expect(kinds((c) => { c.sameSite = 'Strict'; })).toEqual(['sameSite:cookie.security_tightened']);
    expect(kinds((c) => { c.sameSite = 'None'; })).toEqual(['sameSite:cookie.security_loosened']);
    expect(kinds((c) => { delete c.sameSite; })).toEqual(['sameSite:cookie.security_loosened']);
    expect(kinds((c) => { c.secure = false; })).toEqual(['secure:cookie.security_loosened']);
    expect(kinds((c) => { c.httpOnly = true; })).toEqual(['httpOnly:cookie.security_tightened']);
    expect(kinds((c) => { c.domain = '.example.com'; })).toEqual(['domain:cookie.domain_changed']);

    const unset = edited((r) => { delete cookie(r).sameSite; });
    expect(only(diffRegistry(unset, baseRegistry())).kind).toBe('cookie.security_loosened'); // unset -> Lax: unprovable
    expect(only(diffRegistry(unset, edited((r) => { cookie(r).sameSite = 'Strict'; }))).kind).toBe('cookie.security_tightened');
  });
});

describe('table row: new processor, country or transfer mechanism', () => {
  it('processor change affects every purpose with an artefact using it', () => {
    const diff = diffOf((r) => {
      r.processors[0]!.country = 'US';
      r.processors[0]!.transferMechanism = 'scc';
      storage(r).processor = 'plausible';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'processor.country_changed', classification: 'material', affects: ['analytics:reconsent', 'contact:notice_update'] },
      { kind: 'processor.transfer_changed', classification: 'material', affects: ['analytics:reconsent', 'contact:notice_update'] },
      { kind: 'artefact.processor_added', classification: 'material', affects: ['contact:notice_update'] },
    ]);
    expect(diff.changes[0]).toMatchObject({ path: 'processors.plausible.country', before: 'EE', after: 'US' });
  });

  it('processor used only by non-consent purposes does not trigger re-consent', () => {
    const diff = diffOf((r) => { r.processors[1]!.transferMechanism = 'scc'; });
    expect(shape(only(diff))).toEqual({
      kind: 'processor.transfer_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(diff.reconsentRequired).toBe(false);
    expect(diff.purposesNeedingBump).toEqual(['contact']);
  });

  it('new processor with a new artefact', () => {
    const diff = diffOf((r) => {
      r.processors.push({ id: 'cdn', name: 'CDN SAS', country: 'FR' });
      r.artefacts.push({ id: 'cdn_script', kind: 'script', src: 'https://cdn.example/x.js', purposes: ['analytics'], processor: 'cdn' });
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'processor.added', classification: 'material', affects: ['analytics:reconsent'] },
      { kind: 'artefact.added', classification: 'material', affects: ['analytics:reconsent'] },
    ]);
  });

  it('a processor no artefact uses is charged to every purpose', () => {
    const change = only(diffOf((r) => r.processors.push({ id: 'ghost', name: 'Ghost BV', country: 'NL' })));
    expect(shape(change)).toEqual({
      kind: 'processor.added',
      classification: 'material',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
    expect(change.note).toMatch(/No artefact uses this processor/);
  });

  it('artefact switching processor is material; dropping it is not', () => {
    expect(shape(only(diffOf((r) => { cookie(r).processor = 'mailer'; })))).toEqual({
      kind: 'artefact.processor_changed',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(shape(only(diffOf((r) => { delete cookie(r).processor; })))).toMatchObject({
      kind: 'artefact.processor_removed',
      classification: 'not_material',
    });
  });

  it('processor identity fields', () => {
    const kindsOf = (edit: (r: Registry) => void) => diffOf(edit).changes.map((c) => `${c.kind}=${c.classification}`);
    expect(kindsOf((r) => { r.processors[1]!.name = 'Mailer Corp'; })).toEqual(['processor.name_changed=material']);
    expect(kindsOf((r) => { r.processors[1]!.legalEntity = 'Mailer Inc, Delaware'; })).toEqual(['processor.legal_entity_changed=material']);
    expect(kindsOf((r) => { r.processors[1]!.firstParty = true; })).toEqual(['processor.first_party_changed=material']);
    expect(kindsOf((r) => { r.processors[1]!.firstParty = false; })).toEqual([]);
    // "Mailer Inc" -> "Mailer Inc." on a non-consent purpose: provably neutral, nothing to confirm.
    expect(kindsOf((r) => { r.processors[1]!.name = 'Mailer Inc.'; })).toEqual(['processor.name_formatting_changed=not_material']);
    // Same kind of edit on a processor serving a consent purpose asks for confirmation.
    expect(kindsOf((r) => { r.processors[0]!.name = 'PLAUSIBLE Insights OÜ'; })).toEqual(['processor.name_formatting_changed=needs_confirmation']);
  });

  it('processor links are presumed non-material and need confirmation', () => {
    const diff = diffOf((r) => {
      r.processors[1]!.dpaUrl = 'https://mailer.example/dpa';
      r.processors[1]!.subjectRequestProcess = 'privacy@mailer.example';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'processor.metadata_changed', classification: 'needs_confirmation', affects: ['contact:confirmation'] },
      { kind: 'processor.metadata_changed', classification: 'needs_confirmation', affects: ['contact:confirmation'] },
    ]);
    expect(diff.changes.map((c) => c.path)).toEqual(['processors.mailer.dpaUrl', 'processors.mailer.subjectRequestProcess']);
  });
});

describe('table row: longer retention or cookie lifetime', () => {
  it.each([
    ['90d', '180d', 'purpose.retention_longer', 'material'],
    ['90d', '30d', 'purpose.retention_shorter', 'not_material'],
    ['90d', 'session', 'purpose.retention_shorter', 'not_material'],
    ['session', '9d', 'purpose.retention_longer', 'material'],
    ['90d', 'until-withdrawn', 'purpose.retention_changed', 'material'],
    ['until-withdrawn', '90d', 'purpose.retention_changed', 'material'],
    ['30d-after-closed', '30d-after-signup', 'purpose.retention_changed', 'material'],
    ['30d-after-closed', '10d-after-closed', 'purpose.retention_shorter', 'not_material'],
    ['30d-after-closed', '30d', 'purpose.retention_changed', 'material'],
    ['90d', '090d', 'purpose.retention_reformatted', 'not_material'],
  ])('retention %s -> %s is %s (%s)', (before, after, kind, classification) => {
    const previous = edited((r) => { purpose(r, 'analytics').retention = before; });
    const next = edited((r) => { purpose(r, 'analytics').retention = after; });
    const change = only(diffRegistry(previous, next));
    expect(change).toMatchObject({ kind, classification, before, after, path: 'purposes.analytics.retention' });
  });

  it.each([
    ['365d', 'cookie.duration_longer', 'material'],
    ['7d', 'cookie.duration_shorter', 'not_material'],
    ['session', 'cookie.duration_shorter', 'not_material'],
    // Not a cookie duration the schema accepts; whatever the diff cannot read is material.
    ['2w', 'cookie.duration_changed', 'material'],
  ])('cookie 30d -> %s is %s (%s)', (after, kind, classification) => {
    expect(only(diffOf((r) => { cookie(r).duration = after; }))).toMatchObject({ kind, classification });
  });
});

describe('table rows: wording', () => {
  it('reworded description is material: the compiler cannot tell whether scope widened', () => {
    const diff = diffOf((r) => {
      purpose(r, 'analytics').description.en = 'We count page views and clicks to improve the site.';
    });
    const change = only(diff);
    expect(shape(change)).toEqual({
      kind: 'purpose.description_changed',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(change.path).toBe('purposes.analytics.description.en');
  });

  it('reworded title in a non-default locale is material too', () => {
    expect(shape(only(diffOf((r) => { purpose(r, 'contact').title.de = 'Anfragen und Werbung'; })))).toEqual({
      kind: 'purpose.title_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
  });

  it('whitespace, case and punctuation only: confirmation for consent purposes', () => {
    const diff = diffOf((r) => {
      purpose(r, 'analytics').description.en = 'We count page views,  to see which pages are read';
      purpose(r, 'analytics').title.en = 'ANALYTICS';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'purpose.title_formatting_changed', classification: 'needs_confirmation', affects: ['analytics:confirmation'] },
      { kind: 'purpose.description_formatting_changed', classification: 'needs_confirmation', affects: ['analytics:confirmation'] },
    ]);
    expect(diff.purposesNeedingBump).toEqual([]);
    expect(diff.reconsentRequired).toBe(false);
  });

  it('whitespace, case and punctuation only: not material for non-consent purposes', () => {
    expect(shape(only(diffOf((r) => { purpose(r, 'contact').description.en = 'We answer the message you send us'; })))).toEqual({
      kind: 'purpose.description_formatting_changed',
      classification: 'not_material',
      affects: ['contact:changelog'],
    });
  });

  it('a new locale is a translation to confirm, on either basis', () => {
    const diff = diffOf((r) => {
      r.locales.push('fr');
      purpose(r, 'analytics').title.fr = 'Statistiques';
      purpose(r, 'contact').title.fr = 'Contact';
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'registry.locale_added', classification: 'not_material', affects: ['analytics:changelog', 'contact:changelog'] },
      { kind: 'purpose.title_locale_added', classification: 'needs_confirmation', affects: ['analytics:confirmation'] },
      { kind: 'purpose.title_locale_added', classification: 'needs_confirmation', affects: ['contact:confirmation'] },
    ]);
    expect(diff.reconsentRequired).toBe(false);
  });

  it('a dropped locale is a removal', () => {
    const diff = diffOf((r) => {
      r.locales = ['en'];
      for (const p of r.purposes) {
        delete p.title.de;
        delete p.description.de;
      }
    });
    expect(diff.changes).toHaveLength(5);
    expect(new Set(diff.changes.map((c) => c.classification))).toEqual(new Set(['not_material']));
    expect(diff.changes.map((c) => c.kind)).toContain('purpose.description_locale_removed');
  });

  it('artefact descriptions and field notices follow the same text rule', () => {
    const previous = edited((r) => {
      cookie(r).description = { en: 'Remembers your visit.' };
      r.collectionPoints[0]!.fields[0]!.notice = { en: 'Used to reply to you.' };
    });
    const next = edited((r) => {
      cookie(r).description = { en: 'Remembers your visit and your device.', de: 'Merkt sich Ihren Besuch.' };
      r.collectionPoints[0]!.fields[0]!.notice = { en: 'used to reply to you' };
    });
    expect(diffRegistry(previous, next).changes.map(shape)).toEqual([
      { kind: 'artefact.description_changed', classification: 'material', affects: ['analytics:reconsent'] },
      { kind: 'artefact.description_locale_added', classification: 'needs_confirmation', affects: ['analytics:confirmation'] },
      { kind: 'collection_field.notice_formatting_changed', classification: 'not_material', affects: ['contact:changelog'] },
    ]);
  });

  it('collection point description is internal: confirmation', () => {
    expect(shape(only(diffOf((r) => { r.collectionPoints[0]!.description = 'Form in the footer'; })))).toEqual({
      kind: 'collection_point.description_changed',
      classification: 'needs_confirmation',
      affects: ['contact:confirmation'],
    });
  });
});

describe('table row: controller identity or contact', () => {
  it.each(['name', 'contact', 'address'] as const)('controller.%s affects every purpose', (key) => {
    const change = only(diffOf((r) => { r.controller[key] = 'changed'; }));
    expect(shape(change)).toEqual({
      kind: 'controller.changed',
      classification: 'material',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
    expect(change.path).toBe(`controller.${key}`);
  });

  it('requires a bump of every purpose and re-consent', () => {
    const diff = diffOf((r) => { r.controller.contact = 'dpo@example.com'; });
    expect(diff.purposesNeedingBump).toEqual(['analytics', 'contact']);
    expect(diff.missingVersionBumps).toEqual(['analytics', 'contact']);
    expect(diff.reconsentRequired).toBe(true);
  });
});

describe('table row: lawful basis changes', () => {
  it.each([
    ['analytics', 'legitimate_interest'],
    ['contact', 'consent'],
    ['contact', 'legitimate_interest'],
  ] as const)('%s -> %s blocks the build until reviewed', (id, basis) => {
    const diff = diffOf((r) => { purpose(r, id).basis = basis; });
    const change = only(diff);
    expect(change).toMatchObject({ kind: 'purpose.basis_changed', classification: 'needs_review', after: basis });
    expect(change.affectedPurposes).toMatchObject([{ id, basis, consequence: 'human_review' }]);
    expect(diff.blocked).toBe(true);
    expect(diff.purposesNeedingBump).toEqual([id]);
  });

  it('counts as consent when consent is on either side', () => {
    expect(diffOf((r) => { purpose(r, 'analytics').basis = 'legitimate_interest'; }).reconsentRequired).toBe(true);
    expect(diffOf((r) => { purpose(r, 'contact').basis = 'consent'; }).reconsentRequired).toBe(true);
    expect(diffOf((r) => { purpose(r, 'contact').basis = 'legal_obligation'; }).reconsentRequired).toBe(false);
  });
});

describe('table row: removals', () => {
  it('removed artefact, processor, data category, field, collection point, purpose binding', () => {
    const diff = diffOf((r) => {
      r.artefacts = r.artefacts.filter((a) => a.id !== 'mail_api' && a.id !== 'open_pixel');
      r.processors = r.processors.filter((p) => p.id !== 'mailer');
      purpose(r, 'analytics').dataCategories = ['usage_events'];
      r.collectionPoints[0]!.fields.pop();
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'purpose.data_category_removed', classification: 'not_material', affects: ['analytics:changelog'] },
      { kind: 'processor.removed', classification: 'not_material', affects: ['contact:changelog'] },
      { kind: 'artefact.removed', classification: 'not_material', affects: ['analytics:changelog'] },
      { kind: 'artefact.removed', classification: 'not_material', affects: ['contact:changelog'] },
      { kind: 'collection_field.removed', classification: 'not_material', affects: ['contact:changelog'] },
    ]);
    expect(diff).toMatchObject({ purposesNeedingBump: [], reconsentRequired: false, blocked: false });
    expect(diff.changes[2]!.before).toMatchObject({ id: 'open_pixel' });
  });

  it('removed purpose and collection point', () => {
    const diff = diffOf((r) => {
      r.purposes = r.purposes.filter((p) => p.id !== 'contact');
      r.collectionPoints = [];
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'purpose.removed', classification: 'not_material', affects: ['contact:changelog'] },
      { kind: 'collection_point.removed', classification: 'not_material', affects: ['contact:changelog'] },
    ]);
  });

  it('artefact unbound from a purpose', () => {
    const previous = edited((r) => storage(r).purposes.push('analytics'));
    expect(shape(only(diffRegistry(previous, baseRegistry())))).toEqual({
      kind: 'artefact.purpose_removed',
      classification: 'not_material',
      affects: ['analytics:changelog'],
    });
  });
});

describe('strict default: what the compiler cannot classify is material', () => {
  it('purpose default', () => {
    expect(only(diffOf((r) => { purpose(r, 'analytics').default = 'granted'; }))).toMatchObject({
      kind: 'purpose.default_granted',
      classification: 'material',
    });
    // Omitted means denied: nothing changed.
    expect(diffOf((r) => { delete purpose(r, 'analytics').default; }).changes).toEqual([]);
    const granted = edited((r) => { purpose(r, 'analytics').default = 'granted'; });
    expect(only(diffRegistry(granted, baseRegistry()))).toMatchObject({
      kind: 'purpose.default_denied',
      classification: 'not_material',
    });
  });

  it('fields this module does not know', () => {
    const diff = diffOf((r) => {
      Object.assign(r, { dpo: { name: 'Jo' } });
      Object.assign(purpose(r, 'contact'), { recipients: ['partners'] });
      Object.assign(r.processors[1]!, { subProcessors: ['x'] });
      Object.assign(cookie(r), { partitioned: true });
      Object.assign(r.collectionPoints[0]!, { endpoint: '/api/contact' });
      Object.assign(r.collectionPoints[0]!.fields[0]!, { sensitive: true });
      Object.assign(r.controller, { representative: 'EU Rep Ltd' });
    });
    expect(diff.changes.map((c) => `${c.key}=${c.classification}`)).toEqual([
      'controller.changed@controller.representative=material',
      'registry.unclassified_changed@dpo=material',
      'purpose.unclassified_changed@purposes.contact.recipients=material',
      'processor.unclassified_changed@processors.mailer.subProcessors=material',
      'artefact.unclassified_changed@artefacts.visit_cookie.partitioned=material',
      'collection_field.unclassified_changed@collectionPoints.contact_form.fields.email.sensitive=material',
      'collection_point.unclassified_changed@collectionPoints.contact_form.endpoint=material',
    ]);
  });

  it('an unknown field that did not change is not reported', () => {
    const withExtra = () => edited((r) => Object.assign(purpose(r, 'contact'), { recipients: ['partners'] }));
    expect(diffRegistry(withExtra(), withExtra()).changes).toEqual([]);
  });

  it('registry format version', () => {
    const next = edited((r) => Object.assign(r, { version: 2 }));
    expect(only(diffRegistry(baseRegistry(), next))).toMatchObject({
      kind: 'registry.format_version_changed',
      classification: 'material',
    });
  });

  it('references to undeclared purposes are skipped, not invented', () => {
    const change = only(diffOf((r) => r.artefacts.push({ id: 'x', kind: 'pixel', url: 'https://x.example', purposes: ['nope'] })));
    expect(change).toMatchObject({ kind: 'artefact.added', classification: 'material', affectedPurposes: [] });
  });
});

describe('version bumps', () => {
  const widen = (r: Registry) => purpose(r, 'analytics').dataCategories.push('device_type');

  it('material change without a bump is an error', () => {
    const diff = diffOf(widen);
    expect(diff.purposesNeedingBump).toEqual(['analytics']);
    expect(diff.missingVersionBumps).toEqual(['analytics']);
    expect(diff.versionIssues).toMatchObject([
      { purposeId: 'analytics', code: 'missing_bump', severity: 'error', previousVersion: 3, nextVersion: 3 },
    ]);
  });

  it('material change with a bump of one is clean', () => {
    const diff = diffOf((r) => {
      widen(r);
      purpose(r, 'analytics').version = 4;
    });
    expect(diff).toMatchObject({
      purposesNeedingBump: ['analytics'],
      missingVersionBumps: [],
      unnecessaryBumps: [],
      versionIssues: [],
    });
  });

  it('a bump is not itself a change, and an unneeded one is a warning', () => {
    const diff = diffOf((r) => { purpose(r, 'contact').version = 2; });
    expect(diff.changes).toEqual([]);
    expect(diff.unnecessaryBumps).toEqual(['contact']);
    expect(diff.versionIssues).toMatchObject([{ purposeId: 'contact', code: 'unnecessary_bump', severity: 'warning' }]);
    expect(diff.reconsentRequired).toBe(false);
  });

  it('non-material changes do not justify a bump', () => {
    const diff = diffOf((r) => {
      purpose(r, 'analytics').retention = '30d';
      purpose(r, 'analytics').title.en = 'analytics';
      purpose(r, 'analytics').version = 4;
    });
    expect(diff.unnecessaryBumps).toEqual(['analytics']);
  });

  it('a version going down is an error, and still a missing bump when one was due', () => {
    const diff = diffOf((r) => {
      widen(r);
      purpose(r, 'analytics').version = 2;
      purpose(r, 'contact').version = 0;
    });
    expect(diff.missingVersionBumps).toEqual(['analytics']);
    expect(diff.versionIssues).toMatchObject([
      { purposeId: 'analytics', code: 'version_decreased', severity: 'error', previousVersion: 3, nextVersion: 2 },
      { purposeId: 'contact', code: 'version_decreased', severity: 'error' },
    ]);
  });

  it('a version skipping a number is an error, needed or not', () => {
    const diff = diffOf((r) => {
      widen(r);
      purpose(r, 'analytics').version = 5;
      purpose(r, 'contact').version = 3;
    });
    expect(diff.missingVersionBumps).toEqual([]);
    expect(diff.unnecessaryBumps).toEqual(['contact']);
    expect(diff.versionIssues).toMatchObject([
      { purposeId: 'analytics', code: 'version_skipped', severity: 'error' },
      { purposeId: 'contact', code: 'version_skipped', severity: 'error' },
    ]);
  });
});

describe('overrides: a human may escalate, never downgrade', () => {
  const TYPO = 'purpose.title_formatting_changed@purposes.analytics.title.en';
  const WIDER = 'purpose.data_category_added@purposes.analytics.dataCategories.device_type';
  const next = () =>
    edited((r) => {
      purpose(r, 'analytics').title.en = 'analytics';
      purpose(r, 'analytics').dataCategories.push('device_type');
    });
  const find = (diff: RegistryDiff, key: string) => diff.changes.find((c) => c.key === key)!;

  it('escalation is applied to the change and its purposes', () => {
    const typoOnly = edited((r) => { purpose(r, 'analytics').title.en = 'analytics'; });
    expect(diffRegistry(baseRegistry(), typoOnly).reconsentRequired).toBe(false);

    const diff = diffRegistry(baseRegistry(), typoOnly, { [TYPO]: 'material' });
    expect(find(diff, TYPO)).toMatchObject({
      classification: 'material',
      defaultClassification: 'needs_confirmation',
      escalated: true,
      affectedPurposes: [{ id: 'analytics', classification: 'material', consequence: 'reconsent' }],
    });
    expect(diff).toMatchObject({
      purposesNeedingBump: ['analytics'],
      missingVersionBumps: ['analytics'],
      reconsentRequired: true,
      rejectedOverrides: [],
    });
  });

  it('escalation to needs_review blocks the build', () => {
    const diff = diffRegistry(baseRegistry(), next(), { [WIDER]: 'needs_review' });
    expect(find(diff, WIDER).affectedPurposes[0]!.consequence).toBe('human_review');
    expect(diff.blocked).toBe(true);
  });

  it('a downgrade is ignored and reported', () => {
    const diff = diffRegistry(baseRegistry(), next(), { [WIDER]: 'not_material', [TYPO]: 'not_material' });
    expect(find(diff, WIDER)).toMatchObject({ classification: 'material', escalated: false });
    expect(find(diff, TYPO)).toMatchObject({ classification: 'needs_confirmation', escalated: false });
    expect(diff.rejectedOverrides).toEqual([
      { key: TYPO, requested: 'not_material', current: 'needs_confirmation', reason: 'downgrade' },
      { key: WIDER, requested: 'not_material', current: 'material', reason: 'downgrade' },
    ]);
    expect(diff.reconsentRequired).toBe(true);
  });

  it('restating the default is a no-op', () => {
    const diff = diffRegistry(baseRegistry(), next(), { [WIDER]: 'material' });
    expect(find(diff, WIDER).escalated).toBe(false);
    expect(diff.rejectedOverrides).toEqual([]);
  });

  it('overrides for changes that do not exist, or that are not classifications, are reported', () => {
    const overrides: Overrides = {
      'purpose.added@purposes.nope': 'material',
      [WIDER]: 'trivial' as never,
    };
    const diff = diffRegistry(baseRegistry(), next(), overrides);
    expect(diff.rejectedOverrides).toEqual([
      { key: WIDER, requested: 'trivial', current: 'material', reason: 'invalid_classification' },
      { key: 'purpose.added@purposes.nope', requested: 'material', reason: 'unknown_change' },
    ]);
  });
});

describe('nextRevision', () => {
  it('bumps by exactly one when re-consent is required', () => {
    const diff = diffOf((r) => purpose(r, 'analytics').dataCategories.push('device_type'));
    expect(nextRevision(7, diff)).toBe(8);
    expect(nextRevision(0, diff)).toBe(1);
  });

  it('stays put otherwise, however many non-consent purposes changed', () => {
    expect(nextRevision(7, diffRegistry(baseRegistry(), baseRegistry()))).toBe(7);
    expect(nextRevision(7, diffOf((r) => purpose(r, 'contact').dataCategories.push('phone')))).toBe(7);
    expect(nextRevision(7, diffOf((r) => { r.artefacts = []; }))).toBe(7);
  });

  it('rejects a revision that is not a non-negative integer', () => {
    const diff = diffRegistry(baseRegistry(), baseRegistry());
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => nextRevision(bad, diff)).toThrow(RangeError);
    }
  });
});

describe('CHANGE_KINDS', () => {
  it('holds a valid classification in both columns for every kind', () => {
    for (const [kind, rule] of Object.entries(CHANGE_KINDS)) {
      expect(CLASSIFICATIONS, kind).toContain(rule.consent);
      expect(CLASSIFICATIONS, kind).toContain(rule.nonConsent);
    }
  });
});
