/** The registry fields the privacy documents read: every one has change kinds of its own. */
import { describe, expect, it } from 'vitest';
import type { Registry, StorageArtefact } from '../types.ts';
import { diffRegistry } from './diff.ts';
import { baseRegistry, edited } from './fixtures.ts';
import type { Change, RegistryDiff } from './model.ts';

/** `baseRegistry()` with every optional document field filled in, so each can be edited. */
function full(edit: (registry: Registry) => void = () => {}): Registry {
  return edited((r) => {
    r.controller.dpo = { name: 'D. Officer', contact: 'dpo@example.com' };
    r.controller.euRepresentative = { name: 'Rep BV', contact: 'rep@example.com' };
    r.securityMeasures = { en: 'TLS everywhere.', de: 'TLS überall.' };
    r.dataCategories = {
      ip_address: { title: { en: 'IP address', de: 'IP-Adresse' } },
      usage_events: { title: { en: 'Usage events', de: 'Nutzungsereignisse' } },
      email: { title: { en: 'Email address', de: 'E-Mail-Adresse' } },
      message: { title: { en: 'Message', de: 'Nachricht' } },
    };
    r.dataSubjectCategories = { visitors: { title: { en: 'Visitors', de: 'Besucher' } } };
    r.retentionEvents = { closed: { en: 'the request is closed', de: 'Abschluss der Anfrage' } };
    const contact = purpose(r, 'contact');
    contact.basis = 'legitimate_interest';
    contact.legitimateInterest = { en: 'Answering people who write to us.', de: 'Anfragen zu beantworten.' };
    contact.processors = ['mailer'];
    purpose(r, 'analytics').processors = [];
    storage(r).duration = '30d';
    const point = r.collectionPoints[0]!;
    point.title = { en: 'Contact form', de: 'Kontaktformular' };
    point.fields[0]!.provision = 'contractual';
    point.fields[0]!.consequence = { en: 'We cannot reply.', de: 'Wir können nicht antworten.' };
    edit(r);
  });
}

const purpose = (registry: Registry, id: string) => registry.purposes.find((p) => p.id === id)!;
const storage = (registry: Registry) => registry.artefacts.find((a) => a.id === 'draft_key') as StorageArtefact;
const diffOf = (edit: (registry: Registry) => void): RegistryDiff => diffRegistry(full(), full(edit));
const only = (diff: RegistryDiff): Change => {
  expect(diff.changes.map((change) => change.key)).toHaveLength(1);
  return diff.changes[0]!;
};
const shape = (change: Change) => ({
  kind: change.kind,
  classification: change.classification,
  affects: change.affectedPurposes.map((p) => `${p.id}:${p.consequence}`),
});

describe('controller statements', () => {
  it('a data protection officer contact is a notice update, never re-consent', () => {
    const diff = diffRegistry(baseRegistry(), edited((r) => (r.controller.dpo = { contact: 'dpo@example.com' })));
    expect(shape(only(diff))).toEqual({
      kind: 'controller.dpo_changed',
      classification: 'material',
      affects: ['analytics:confirmation', 'contact:notice_update'],
    });
    expect(diff.reconsentRequired).toBe(false);
    expect(diff.purposesNeedingBump).toEqual(['contact']);
  });

  it('the supervisory authority and the EU representative are classified the same way', () => {
    expect(only(diffOf((r) => (r.controller.supervisoryAuthority = { name: 'Another authority' })))).toMatchObject({
      kind: 'controller.supervisory_authority_changed',
      path: 'controller.supervisoryAuthority',
    });
    const removed = diffOf((r) => delete r.controller.euRepresentative);
    expect(only(removed).kind).toBe('controller.eu_representative_changed');
    expect(removed.reconsentRequired).toBe(false);
  });

  it('name, contact and address stay material for everyone', () => {
    expect(shape(only(diffOf((r) => (r.controller.address = 'Elsewhere 2'))))).toEqual({
      kind: 'controller.changed',
      classification: 'material',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
  });

  it('security measures need a confirmation', () => {
    expect(shape(only(diffOf((r) => (r.securityMeasures = { en: 'None.', de: 'Keine.' }))))).toMatchObject({
      kind: 'registry.security_measures_changed',
      classification: 'needs_confirmation',
    });
  });
});

describe('purpose statements', () => {
  it('a new recipient on a purpose is material; removing one is not', () => {
    expect(shape(only(diffOf((r) => purpose(r, 'analytics').processors!.push('mailer'))))).toEqual({
      kind: 'purpose.processor_added',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(shape(only(diffOf((r) => (purpose(r, 'contact').processors = []))))).toMatchObject({
      kind: 'purpose.processor_removed',
      classification: 'not_material',
    });
  });

  it('stating that there are no further recipients is not material', () => {
    expect(only(diffOf((r) => delete purpose(r, 'analytics').processors))).toMatchObject({
      kind: 'purpose.processors_stated',
      classification: 'not_material',
    });
  });

  it('a new data-subject category is material; removing one is not', () => {
    expect(shape(only(diffOf((r) => purpose(r, 'analytics').dataSubjects!.push('minors'))))).toEqual({
      kind: 'purpose.data_subject_added',
      classification: 'material',
      affects: ['analytics:reconsent'],
    });
    expect(only(diffOf((r) => (purpose(r, 'contact').dataSubjects = []))).kind).toBe('purpose.data_subject_removed');
  });

  it('introducing automated decision-making blocks the build; describing it differently is material; ending it is not', () => {
    const adm = { logic: { en: 'A score.', de: 'Ein Score.' }, consequences: { en: 'Refusal.', de: 'Ablehnung.' } };
    const introduced = diffOf((r) => (purpose(r, 'analytics').automatedDecisionMaking = adm));
    expect(only(introduced)).toMatchObject({ kind: 'purpose.adm_introduced', classification: 'needs_review' });
    expect(introduced.blocked).toBe(true);

    const withAdm = full((r) => (purpose(r, 'analytics').automatedDecisionMaking = adm));
    const reworded = diffRegistry(withAdm, full((r) => (purpose(r, 'analytics').automatedDecisionMaking = { ...adm, logic: { en: 'Another score.', de: 'Ein anderer Score.' } })));
    expect(only(reworded)).toMatchObject({ kind: 'purpose.adm_changed', classification: 'material' });
    expect(only(diffRegistry(withAdm, full()))).toMatchObject({ kind: 'purpose.adm_removed', classification: 'not_material' });
  });

  it('stating "none" where a released registry said nothing needs a confirmation', () => {
    const silent = full((r) => delete purpose(r, 'analytics').automatedDecisionMaking);
    expect(only(diffRegistry(silent, full()))).toMatchObject({ kind: 'purpose.adm_declared_none', classification: 'needs_confirmation' });
  });

  it('the legitimate interest is diffed per locale like any text the visitor reads', () => {
    expect(shape(only(diffOf((r) => (purpose(r, 'contact').legitimateInterest!.en = 'Selling your address.'))))).toEqual({
      kind: 'purpose.legitimate_interest_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(only(diffOf((r) => (purpose(r, 'contact').legitimateInterest!.en = 'answering people who write to us'))).kind).toBe(
      'purpose.legitimate_interest_formatting_changed',
    );
    const before = full((r) => delete purpose(r, 'contact').legitimateInterest);
    expect(only(diffRegistry(before, full()))).toMatchObject({ kind: 'purpose.legitimate_interest_added', classification: 'material' });
    expect(only(diffRegistry(full(), before)).kind).toBe('purpose.legitimate_interest_removed');
  });
});

describe('glossaries', () => {
  it('a special-category flag turning on needs review, and so does turning it off', () => {
    const on = diffOf((r) => (r.dataCategories!.email!.special = true));
    expect(shape(only(on))).toEqual({ kind: 'data_category.special_flagged', classification: 'needs_review', affects: ['contact:human_review'] });
    expect(on.blocked).toBe(true);
    const flagged = full((r) => (r.dataCategories!.email!.special = true));
    expect(only(diffRegistry(flagged, full()))).toMatchObject({ kind: 'data_category.special_unflagged', classification: 'needs_review' });
  });

  it('a category that arrives already flagged needs review too', () => {
    const diff = diffOf((r) => (r.dataCategories!.health = { title: { en: 'Health data', de: 'Gesundheitsdaten' }, special: true }));
    expect(diff.changes.map((change) => change.kind)).toEqual(['data_category.added', 'data_category.special_flagged']);
    expect(diff.blocked).toBe(true);
  });

  it('naming an id is not material; renaming it is, for the purposes that use it', () => {
    expect(only(diffOf((r) => delete r.dataCategories!.message))).toMatchObject({ kind: 'data_category.removed', classification: 'not_material' });
    expect(shape(only(diffOf((r) => (r.dataCategories!.email!.title.en = 'Email address and phone number'))))).toEqual({
      kind: 'data_category.title_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(shape(only(diffOf((r) => (r.dataSubjectCategories!.visitors!.title.en = 'Customers'))))).toMatchObject({
      kind: 'data_subject_category.title_changed',
      affects: ['analytics:reconsent', 'contact:notice_update'],
    });
    expect(only(diffOf((r) => (r.dataSubjectCategories!.staff = { title: { en: 'Staff', de: 'Beschäftigte' } }))).kind).toBe('data_subject_category.added');
    expect(shape(only(diffOf((r) => (r.retentionEvents!.closed!.en = 'the account is deleted'))))).toEqual({
      kind: 'retention_event.description_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(only(diffOf((r) => delete r.retentionEvents!.closed)).kind).toBe('retention_event.removed');
  });
});

describe('processors', () => {
  it('a role change is material for the purposes the processor serves', () => {
    expect(shape(only(diffOf((r) => (r.processors[1]!.role = 'independent_controller'))))).toEqual({
      kind: 'processor.role_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    expect(diffOf((r) => (r.processors[1]!.role = 'processor')).changes).toEqual([]);
  });

  it('a processor listed by a purpose is attributed to that purpose, not to every purpose', () => {
    const diff = diffOf((r) => {
      r.processors.push({ id: 'crm', name: 'CRM BV', country: 'NL' });
      purpose(r, 'contact').processors!.push('crm');
    });
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'purpose.processor_added', classification: 'material', affects: ['contact:notice_update'] },
      { kind: 'processor.added', classification: 'material', affects: ['contact:notice_update'] },
    ]);
    expect(diff.changes[1]!.note).toBeUndefined();
    expect(diff.reconsentRequired).toBe(false);
  });

  it('only a processor referenced nowhere is still charged to every purpose', () => {
    const change = only(diffOf((r) => r.processors.push({ id: 'ghost', name: 'Ghost BV', country: 'NL' })));
    expect(change.affectedPurposes.map((p) => p.id)).toEqual(['analytics', 'contact']);
    expect(change.note).toMatch(/no purpose lists it/);
  });
});

describe('storage lifetime', () => {
  it('compares declared lifetimes, with "persistent" as the longest', () => {
    const kindOf = (duration: string | undefined) => only(diffOf((r) => (duration === undefined ? delete storage(r).duration : (storage(r).duration = duration)))).kind;
    expect(kindOf('60d')).toBe('storage.duration_longer');
    expect(kindOf('7d')).toBe('storage.duration_shorter');
    expect(kindOf('persistent')).toBe('storage.duration_longer');
    expect(kindOf(undefined)).toBe('storage.duration_removed');
    expect(only(diffRegistry(baseRegistry(), edited((r) => (storage(r).duration = 'persistent'))))).toMatchObject({
      kind: 'storage.duration_declared',
      classification: 'not_material',
    });
  });
});

describe('collection points', () => {
  it('a different provision is material; a first statement needs a confirmation', () => {
    expect(shape(only(diffOf((r) => (r.collectionPoints[0]!.fields[1]!.provision = 'statutory'))))).toEqual({
      kind: 'collection_field.provision_changed',
      classification: 'material',
      affects: ['contact:notice_update'],
    });
    const silent = full((r) => delete r.collectionPoints[0]!.fields[1]!.provision);
    expect(only(diffRegistry(silent, full()))).toMatchObject({ kind: 'collection_field.provision_stated', classification: 'needs_confirmation' });
  });

  it('title and consequence are texts', () => {
    expect(only(diffOf((r) => (r.collectionPoints[0]!.title!.en = 'Complaints'))).kind).toBe('collection_point.title_changed');
    expect(only(diffOf((r) => (r.collectionPoints[0]!.fields[0]!.consequence!.de = 'Wir löschen Ihr Konto.'))).kind).toBe('collection_field.consequence_changed');
  });
});

describe('nothing new falls into the catch-all', () => {
  const adm = { logic: { en: 'A score.', de: 'Ein Score.' }, consequences: { en: 'Refusal.', de: 'Ablehnung.' } };
  /** One edit per new field: set, changed and removed. */
  const edits: Record<string, (registry: Registry) => void> = {
    'controller.dpo set to false': (r) => (r.controller.dpo = false),
    'controller.dpo removed': (r) => delete r.controller.dpo,
    'controller.supervisoryAuthority changed': (r) => (r.controller.supervisoryAuthority = { name: 'X', url: 'https://x.example', address: 'Y' }),
    'controller.supervisoryAuthority removed': (r) => delete r.controller.supervisoryAuthority,
    'controller.euRepresentative changed': (r) => (r.controller.euRepresentative!.address = 'Somewhere'),
    'controller.euRepresentative removed': (r) => delete r.controller.euRepresentative,
    'purposes[].automatedDecisionMaking set': (r) => (purpose(r, 'contact').automatedDecisionMaking = adm),
    'purposes[].automatedDecisionMaking removed': (r) => delete purpose(r, 'contact').automatedDecisionMaking,
    'purposes[].legitimateInterest changed': (r) => (purpose(r, 'contact').legitimateInterest = { en: 'Other.' }),
    'purposes[].legitimateInterest removed': (r) => delete purpose(r, 'contact').legitimateInterest,
    'purposes[].dataSubjects changed': (r) => (purpose(r, 'contact').dataSubjects = ['customers']),
    'purposes[].dataSubjects removed': (r) => delete purpose(r, 'contact').dataSubjects,
    'purposes[].processors changed': (r) => (purpose(r, 'analytics').processors = ['mailer']),
    'purposes[].processors removed': (r) => delete purpose(r, 'contact').processors,
    'purposes[].processors emptied statement removed': (r) => delete purpose(r, 'analytics').processors,
    'processors[].role set': (r) => (r.processors[0]!.role = 'joint_controller'),
    'collectionPoints[].title changed': (r) => (r.collectionPoints[0]!.title = { en: 'Other', fr: 'Autre' }),
    'collectionPoints[].title removed': (r) => delete r.collectionPoints[0]!.title,
    'fields[].provision changed': (r) => (r.collectionPoints[0]!.fields[0]!.provision = 'voluntary'),
    'fields[].provision removed': (r) => delete r.collectionPoints[0]!.fields[0]!.provision,
    'fields[].consequence changed': (r) => (r.collectionPoints[0]!.fields[0]!.consequence = { en: 'Nothing happens.' }),
    'fields[].consequence removed': (r) => delete r.collectionPoints[0]!.fields[0]!.consequence,
    'securityMeasures changed': (r) => (r.securityMeasures = { en: 'Other.' }),
    'securityMeasures removed': (r) => delete r.securityMeasures,
    'dataCategories entry changed': (r) => (r.dataCategories!.email = { title: { en: 'Mail' }, special: true }),
    'dataCategories removed': (r) => delete r.dataCategories,
    'dataSubjectCategories entry changed': (r) => (r.dataSubjectCategories!.visitors = { title: { en: 'People' } }),
    'dataSubjectCategories removed': (r) => delete r.dataSubjectCategories,
    'retentionEvents entry changed': (r) => (r.retentionEvents!.closed = { en: 'the end' }),
    'retentionEvents removed': (r) => delete r.retentionEvents,
    'storage duration changed': (r) => (storage(r).duration = 'persistent'),
    'storage duration removed': (r) => delete storage(r).duration,
  };

  it.each(Object.keys(edits))('%s', (name) => {
    for (const diff of [diffOf(edits[name]!), diffRegistry(full(edits[name]), full())]) {
      expect(diff.changes.length, 'the edit is seen').toBeGreaterThan(0);
      expect(diff.changes.map((change) => change.kind).filter((kind) => kind.endsWith('unclassified_changed'))).toEqual([]);
      for (const change of diff.changes) expect(['controller.changed'], change.key).not.toContain(change.kind);
    }
  });
});

describe('content security policy', () => {
  const inline = { directive: 'style-src', sources: ["'unsafe-inline'"], reason: 'Legacy widget.' };

  it('a loosening needs a confirmation and never re-consent; removing it is not material', () => {
    const loosened = diffRegistry(full(), full((r) => (r.csp = { allow: [inline] })));
    expect(shape(only(loosened))).toEqual({
      kind: 'csp.loosened',
      classification: 'needs_confirmation',
      affects: ['analytics:confirmation', 'contact:confirmation'],
    });
    expect(only(loosened).path).toBe("csp.allow.style-src.'unsafe-inline'");
    expect(loosened.reconsentRequired).toBe(false);
    expect(loosened.purposesNeedingBump).toEqual([]);
    expect(only(diffRegistry(full((r) => (r.csp = { allow: [inline] })), full()))).toMatchObject({ kind: 'csp.tightened', classification: 'not_material' });
  });

  it('is diffed per source, whatever the order or grouping of the entries', () => {
    const before = full((r) => (r.csp = { allow: [{ ...inline, sources: ["'unsafe-inline'", 'https://a.example'] }] }));
    const after = full((r) => (r.csp = { allow: [{ ...inline, sources: ['https://a.example'] }, { directive: 'img-src', sources: ['data:'], reason: 'Inline icons.' }, { ...inline, sources: ["'unsafe-inline'"] }] }));
    expect(diffRegistry(before, after).changes.map((change) => [change.kind, change.path])).toEqual([['csp.loosened', 'csp.allow.img-src.data:']]);
  });

  it('report-only and a dropped upgrade-insecure-requests are loosenings', () => {
    expect(only(diffRegistry(full(), full((r) => (r.csp = { reportOnly: true })))).kind).toBe('csp.loosened');
    expect(only(diffRegistry(full((r) => (r.csp = { reportOnly: true })), full((r) => (r.csp = { reportOnly: false })))).kind).toBe('csp.tightened');
    expect(only(diffRegistry(full(), full((r) => (r.csp = { upgradeInsecureRequests: false })))).kind).toBe('csp.loosened');
    expect(diffRegistry(full(), full((r) => (r.csp = { upgradeInsecureRequests: true, reportOnly: false, allow: [] }))).changes).toEqual([]);
  });

  it('a reworded reason and a moved report endpoint are not material', () => {
    expect(only(diffRegistry(full((r) => (r.csp = { allow: [inline] })), full((r) => (r.csp = { allow: [{ ...inline, reason: 'Legacy widget, ticket WEB-1.' }] })))).kind).toBe('csp.reason_changed');
    expect(only(diffRegistry(full(), full((r) => (r.csp = { reportUri: '/csp-reports' })))).kind).toBe('csp.reporting_changed');
  });

  it('never falls into the catch-all', () => {
    const diff = diffRegistry(full(), full((r) => (r.csp = { allow: [inline], reportOnly: true, reportUri: '/r', reportTo: 'csp', upgradeInsecureRequests: false })));
    expect(diff.changes.map((change) => change.kind).sort()).toEqual(['csp.loosened', 'csp.loosened', 'csp.loosened', 'csp.reporting_changed', 'csp.reporting_changed']);
  });
});

describe('consent receipts', () => {
  const optOut = (reason = 'Receipts are kept by the parent site, ticket PRIV-12.') => ({ optOut: { reason } });
  const receipts = (value: Registry['receipts']) => full((r) => (value === undefined ? delete r.receipts : (r.receipts = value)));
  const between = (before: Registry['receipts'], after: Registry['receipts']) => only(diffRegistry(receipts(before), receipts(after)));

  it('declaring an endpoint, where there was none or an opt-out, is not material', () => {
    expect(shape(between(undefined, { endpoint: '/consent-receipts' }))).toEqual({
      kind: 'receipts.endpoint_declared',
      classification: 'not_material',
      affects: ['analytics:changelog'],
    });
    expect(between(optOut(), { endpoint: '/consent-receipts' })).toMatchObject({ kind: 'receipts.endpoint_declared', path: 'receipts.endpoint', before: optOut(), after: '/consent-receipts' });
  });

  it('moving the endpoint is not material', () => {
    expect(between({ endpoint: '/consent-receipts' }, { endpoint: '/api/receipts' })).toMatchObject({
      kind: 'receipts.endpoint_changed',
      path: 'receipts.endpoint',
      classification: 'not_material',
      before: '/consent-receipts',
      after: '/api/receipts',
    });
  });

  it('switching to the opt-out needs a confirmation, and never re-consent', () => {
    const diff = diffRegistry(receipts({ endpoint: '/consent-receipts' }), receipts(optOut()));
    expect(shape(only(diff))).toEqual({ kind: 'receipts.opted_out', classification: 'needs_confirmation', affects: ['analytics:confirmation'] });
    expect(only(diff)).toMatchObject({ path: 'receipts.optOut', before: { endpoint: '/consent-receipts' }, after: optOut() });
    expect(diff.reconsentRequired).toBe(false);
    expect(diff.purposesNeedingBump).toEqual([]);
    // Stating the opt-out for the first time is the same decision.
    expect(between(undefined, optOut()).kind).toBe('receipts.opted_out');
  });

  it('removing the section needs a confirmation too', () => {
    expect(shape(between({ endpoint: '/consent-receipts' }, undefined))).toEqual({ kind: 'receipts.removed', classification: 'needs_confirmation', affects: ['analytics:confirmation'] });
    expect(between(optOut(), undefined)).toMatchObject({ kind: 'receipts.removed', path: 'receipts' });
  });

  it('a reworded opt-out reason is not material', () => {
    expect(between(optOut(), optOut('The parent site keeps them, ticket PRIV-13.'))).toMatchObject({ kind: 'receipts.opt_out_reason_changed', path: 'receipts.optOut.reason', classification: 'not_material' });
  });

  it('is attributed to the consent purposes, and to nobody else', () => {
    const before = receipts({ endpoint: '/consent-receipts' });
    const after = receipts(optOut());
    after.purposes.find((p) => p.id === 'analytics')!.basis = 'legitimate_interest';
    after.purposes.find((p) => p.id === 'analytics')!.legitimateInterest = { en: 'Counting visits.', de: 'Besuche zu zählen.' };
    delete after.purposes.find((p) => p.id === 'analytics')!.default;
    const change = diffRegistry(before, after).changes.find((c) => c.kind === 'receipts.opted_out');
    expect(change?.affectedPurposes.map((p) => p.id)).toEqual(['analytics']);
  });

  it('never falls into the catch-all, and an unchanged section is no change', () => {
    expect(diffRegistry(receipts({ endpoint: '/a' }), receipts({ endpoint: '/a' })).changes).toEqual([]);
    expect(diffRegistry(receipts(optOut()), receipts(optOut())).changes).toEqual([]);
    for (const [before, after] of [
      [undefined, { endpoint: '/a' }],
      [{ endpoint: '/a' }, optOut()],
      [optOut(), undefined],
    ] as const) {
      expect(diffRegistry(receipts(before), receipts(after)).changes.map((c) => c.kind).filter((kind) => kind.endsWith('unclassified_changed'))).toEqual([]);
    }
  });
});

describe('stylesheets, fonts and media', () => {
  const font = { id: 'brand_font', kind: 'font' as const, src: 'https://fonts.example/brand.woff2', processor: 'mailer', purposes: ['contact'] };

  it('a new third-party resource is material for its purposes, and removing it is not', () => {
    expect(shape(only(diffRegistry(full(), full((r) => r.artefacts.push(font)))))).toEqual({ kind: 'artefact.added', classification: 'material', affects: ['contact:notice_update'] });
    expect(only(diffRegistry(full((r) => r.artefacts.push(font)), full())).kind).toBe('artefact.removed');
  });

  it.each(['stylesheet', 'font', 'media'] as const)('a %s loaded from somewhere else is a changed target', (kind) => {
    const before = full((r) => r.artefacts.push({ ...font, kind }));
    const after = full((r) => r.artefacts.push({ ...font, kind, src: 'https://other.example/brand.woff2' }));
    expect(only(diffRegistry(before, after))).toMatchObject({ kind: 'artefact.target_changed', path: 'artefacts.brand_font.src', classification: 'material' });
  });

  it('a font that becomes a stylesheet is a kind change', () => {
    const diff = diffRegistry(full((r) => r.artefacts.push(font)), full((r) => r.artefacts.push({ ...font, kind: 'stylesheet' })));
    expect(only(diff).kind).toBe('artefact.kind_changed');
  });
});
