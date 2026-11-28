import { describe, expect, it } from 'vitest';
import { baseRegistry, edited } from './diff/fixtures.ts';
import { diffRegistry } from './diff/diff.ts';
import { RULES, validateRegistry, type Change, type Imprint, type Registry, type RuleCode } from './index.ts';

const full = (): Imprint => ({
  legalForm: 'GmbH',
  representedBy: ['Erika Mustermann', 'Max Mustermann'],
  phone: '+49 30 1234567',
  contactForm: '/contact',
  register: { type: 'commercial', court: 'Amtsgericht Charlottenburg', number: 'HRB 123456 B' },
  vatId: 'DE123456789',
  businessId: 'DE123456789-00001',
  editorialResponsible: { name: 'Erika Mustermann', address: 'Hauptstr. 1, 10115 Berlin' },
});

/** The diff fixture with an `imprint` section (and `edit` applied). */
function withImprint(imprint: Imprint = full(), edit: (registry: Registry, imprint: Imprint) => void = () => undefined): Registry {
  return edited((registry) => {
    registry.imprint = imprint;
    edit(registry, imprint);
  });
}

function rulesOf(registry: unknown): RuleCode[] {
  const result = validateRegistry(registry);
  return result.ok ? [] : result.errors.map((error) => error.rule);
}

describe('imprint: validation', () => {
  it('accepts the documented section, and an empty one for a provider with nothing to add', () => {
    expect(rulesOf(withImprint())).toEqual([]);
    expect(rulesOf(withImprint({}))).toEqual([]);
    expect(rulesOf(withImprint({ phone: '030 / 123 456-7' }))).toEqual([]);
    expect(rulesOf(withImprint({ contactForm: 'https://studio.example/kontakt' }))).toEqual([]);
  });

  it('knows its fields, and nothing else', () => {
    expect(rulesOf(withImprint({ ...full(), fax: '+49 30 1234568' } as Imprint))).toEqual(['schema/unknown-property']);
    expect(rulesOf(withImprint({ representedBy: [] }))).toEqual(['schema/format']);
    expect(rulesOf(withImprint({ legalForm: '' }))).toEqual(['schema/format']);
  });

  it('needs the type, court and number of a register entry, and a known type', () => {
    for (const field of ['type', 'court', 'number'] as const) {
      expect(rulesOf(withImprint(full(), (_, imprint) => delete imprint.register?.[field])), field).toEqual(['schema/required']);
    }
    expect(rulesOf(withImprint(full(), (_, imprint) => ((imprint.register as { type: string }).type = 'trade')))).toEqual(['schema/enum']);
  });

  it('needs the name and the address of the person responsible for editorial content', () => {
    for (const field of ['name', 'address'] as const) {
      expect(rulesOf(withImprint(full(), (_, imprint) => delete imprint.editorialResponsible?.[field])), field).toEqual(['schema/required']);
    }
  });

  it("requires the controller's postal address once there is an imprint, and only then", () => {
    const registry = withImprint({}, (r) => delete r.controller.address);
    const result = validateRegistry(registry);
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'imprint/missing-controller-address', path: '/controller' })]);
    delete registry.imprint;
    expect(rulesOf(registry)).toEqual([]);
  });

  it("requires the controller's contact to be an email address once there is an imprint", () => {
    const registry = withImprint({}, (r) => (r.controller.contact = 'https://example.com/contact'));
    const result = validateRegistry(registry);
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'imprint/contact-not-email', path: '/controller/contact' })]);
    delete registry.imprint;
    expect(rulesOf(registry)).toEqual([]);
  });

  it.each(['12345', 'call us', '+49 30 12a456', '+49 (30)'])('refuses the phone %j', (phone) => {
    const result = validateRegistry(withImprint({ phone }));
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'imprint/invalid-phone', path: '/imprint/phone' })]);
  });

  it.each(['contact', 'mailto:hello@example.com', 'javascript:alert(1)', '/kon takt'])('refuses the contact form %j', (contactForm) => {
    const result = validateRegistry(withImprint({ contactForm }));
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'imprint/invalid-contact-form', path: '/imprint/contactForm' })]);
  });

  it.each(['123456789', 'DE 123456789', 'de123456789', 'D1'])('refuses the VAT ID %j', (vatId) => {
    expect(rulesOf(withImprint({ vatId }))).toEqual(['imprint/invalid-vat-id']);
  });

  it('accepts VAT IDs of other member states', () => {
    for (const vatId of ['ATU12345678', 'NL123456789B01', 'FRXX123456789', 'EL123456789']) expect(rulesOf(withImprint({ vatId })), vatId).toEqual([]);
  });

  it('documents every new rule', () => {
    for (const rule of ['imprint/missing-controller-address', 'imprint/contact-not-email', 'imprint/invalid-phone', 'imprint/invalid-contact-form', 'imprint/invalid-vat-id'] as const) {
      expect(RULES[rule]).toBeTruthy();
    }
  });
});

describe('imprint: change classification', () => {
  const shape = (change: Change) => ({ kind: change.kind, path: change.path, classification: change.classification, affects: change.affectedPurposes.length });

  it('adding or removing the section is not material and affects no purpose', () => {
    const added = diffRegistry(baseRegistry(), withImprint());
    expect(added.changes.map(shape)).toEqual([{ kind: 'imprint.added', path: 'imprint', classification: 'not_material', affects: 0 }]);
    expect(added.reconsentRequired).toBe(false);
    expect(added.versionIssues).toEqual([]);
    expect(diffRegistry(withImprint(), baseRegistry()).changes.map(shape)).toEqual([{ kind: 'imprint.removed', path: 'imprint', classification: 'not_material', affects: 0 }]);
  });

  it('reports each changed field on its own, without asking anybody again', () => {
    const after = withImprint(full(), (_, imprint) => {
      imprint.phone = '+49 30 7654321';
      delete imprint.vatId;
      imprint.register = { type: 'commercial', court: 'Amtsgericht Charlottenburg', number: 'HRB 654321 B' };
    });
    const diff = diffRegistry(withImprint(), after);
    expect(diff.changes.map(shape)).toEqual([
      { kind: 'imprint.changed', path: 'imprint.phone', classification: 'not_material', affects: 0 },
      { kind: 'imprint.changed', path: 'imprint.register', classification: 'not_material', affects: 0 },
      { kind: 'imprint.changed', path: 'imprint.vatId', classification: 'not_material', affects: 0 },
    ]);
    expect(diff.reconsentRequired).toBe(false);
    expect(diff.purposesNeedingBump).toEqual([]);
  });

  it('is no change when nothing in it changed', () => {
    expect(diffRegistry(withImprint(), withImprint()).changes).toEqual([]);
  });
});
