import { describe, expect, it } from 'vitest';
import { baseRegistry, edited } from './diff/fixtures.ts';
import { diffRegistry } from './diff/diff.ts';
import {
  RULES,
  SUBJECT_REQUESTS_PURPOSE_ID,
  subjectRequestPurpose,
  validateRegistry,
  type Change,
  type Registry,
  type RuleCode,
  type SubjectRequests,
} from './index.ts';

const section = (): SubjectRequests => ({
  endpoint: '/privacy/requests',
  notify: 'privacy@example.com',
  types: ['access', 'erasure'],
  retention: '3y',
});

/** The diff fixture with a `subjectRequests` section (and `edit` applied). */
function withSection(edit: (registry: Registry, requests: SubjectRequests) => void = () => undefined): Registry {
  return edited((registry) => {
    registry.subjectRequests = section();
    edit(registry, registry.subjectRequests);
  });
}

function rulesOf(registry: unknown): RuleCode[] {
  const result = validateRegistry(registry);
  return result.ok ? [] : result.errors.map((error) => error.rule);
}

describe('subjectRequests: validation', () => {
  it('accepts the documented section, with and without requesterEmail', () => {
    expect(rulesOf(withSection())).toEqual([]);
    expect(rulesOf(withSection((_, requests) => (requests.requesterEmail = { processor: 'mailer' })))).toEqual([]);
    expect(rulesOf(withSection((_, requests) => (requests.retention = '400d')))).toEqual([]);
  });

  it('needs every field but requesterEmail, and nothing else', () => {
    for (const field of ['endpoint', 'notify', 'types', 'retention'] as const) {
      expect(rulesOf(withSection((_, requests) => delete requests[field])), field).toEqual(['schema/required']);
    }
    expect(rulesOf(withSection((_, requests) => Object.assign(requests, { autoDelete: true })))).toEqual(['schema/unknown-property']);
    expect(rulesOf(withSection((_, requests) => (requests.types = [])))).toEqual(['schema/format']);
  });

  it.each([
    ['https://forms.example.org/requests', 'another origin'],
    ['//forms.example.org/requests', 'another origin'],
    ['privacy/requests', 'site-relative path'],
    ['/privacy/requests?x=1', 'query'],
    ['/privacy\\requests', 'backslash'],
  ])('refuses the endpoint %s', (endpoint, why) => {
    const result = validateRegistry(withSection((_, requests) => (requests.endpoint = endpoint)));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([expect.objectContaining({ rule: 'subject-requests/endpoint-not-same-origin', path: '/subjectRequests/endpoint' })]);
    expect(result.errors[0]?.message).toContain(why);
  });

  it('refuses an unknown request type, pointing at it', () => {
    const result = validateRegistry(withSection((_, requests) => ((requests.types as string[]) = ['access', 'rectification'])));
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'subject-requests/unknown-type', path: '/subjectRequests/types/1' })]);
  });

  it.each(['3', '3w', '3m', 'session', 'until-withdrawn', '30d-after-closed', '0d', '1.5y'])('refuses the retention %s', (retention) => {
    expect(rulesOf(withSection((_, requests) => (requests.retention = retention)))).toEqual(['subject-requests/retention-format']);
  });

  it('refuses a requesterEmail processor that is not declared', () => {
    const result = validateRegistry(withSection((_, requests) => (requests.requesterEmail = { processor: 'resend' })));
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'subject-requests/unknown-processor', path: '/subjectRequests/requesterEmail/processor' })]);
  });

  it('counts the requesterEmail processor as referenced', () => {
    const registry = withSection((r, requests) => {
      r.processors.push({ id: 'resend', name: 'Resend', country: 'US', transferMechanism: 'dpf' });
      requests.requesterEmail = { processor: 'resend' };
    });
    expect(rulesOf(registry)).toEqual([]);
    delete registry.subjectRequests?.requesterEmail;
    expect(rulesOf(registry)).toEqual(['processor/unreferenced']);
  });

  it.each(['privacy', 'privacy@', '@example.com', 'privacy@example', 'a b@example.com', 'privacy@example.com\nBcc: x@y.z', 'p<a>@example.com'])(
    'refuses the notify address %j',
    (notify) => {
      expect(rulesOf(withSection((_, requests) => (requests.notify = notify)))).toEqual(['subject-requests/invalid-notify']);
    },
  );

  it('refuses a purpose that takes the id of the built-in one, only while the section exists', () => {
    const registry = withSection((r) => {
      const contact = r.purposes.find((purpose) => purpose.id === 'contact')!;
      contact.id = SUBJECT_REQUESTS_PURPOSE_ID;
      for (const artefact of r.artefacts) artefact.purposes = artefact.purposes.map((id) => (id === 'contact' ? SUBJECT_REQUESTS_PURPOSE_ID : id));
      for (const field of r.collectionPoints[0]!.fields) field.purpose = SUBJECT_REQUESTS_PURPOSE_ID;
    });
    const result = validateRegistry(registry);
    expect(result.ok ? [] : result.errors).toEqual([expect.objectContaining({ rule: 'subject-requests/purpose-id-taken', path: '/purposes/1/id' })]);
    delete registry.subjectRequests;
    expect(rulesOf(registry)).toEqual([]);
  });

  it('documents every new rule', () => {
    for (const rule of [
      'subject-requests/endpoint-not-same-origin',
      'subject-requests/unknown-type',
      'subject-requests/retention-format',
      'subject-requests/unknown-processor',
      'subject-requests/invalid-notify',
      'subject-requests/purpose-id-taken',
    ] as const) {
      expect(RULES[rule]).toBeTruthy();
    }
  });
});

describe('subjectRequestPurpose', () => {
  it('is absent without the section', () => {
    expect(subjectRequestPurpose(baseRegistry())).toBeUndefined();
  });

  it('is a legal obligation over the requester email and request, kept for the retention after closing', () => {
    expect(subjectRequestPurpose(withSection())).toEqual({
      id: 'subject-requests',
      version: 1,
      basis: 'legal_obligation',
      dataCategories: ['requester_email', 'request_details'],
      retention: '3y-after-subject-request-closed',
      automatedDecisionMaking: false,
      dataSubjects: ['requesters'],
      processors: [],
    });
  });

  it('lists the requesterEmail processor as its one recipient', () => {
    expect(subjectRequestPurpose(withSection((_, requests) => (requests.requesterEmail = { processor: 'mailer' })))?.processors).toEqual(['mailer']);
  });

  it('is never written into the purposes of a validated registry', () => {
    const result = validateRegistry(withSection());
    expect(result.ok && result.registry.purposes.map((purpose) => purpose.id)).toEqual(['analytics', 'contact']);
  });
});

describe('subjectRequests: change classification', () => {
  const shape = (change: Change) => ({
    kind: change.kind,
    classification: change.classification,
    affects: change.affectedPurposes.map((purpose) => `${purpose.id}:${purpose.consequence}`),
  });
  const changes = (before: Registry, after: Registry) => diffRegistry(before, after).changes.map(shape);
  const edit = (change: (requests: SubjectRequests, registry: Registry) => void) =>
    changes(
      withSection(),
      withSection((registry, requests) => change(requests, registry)),
    );

  it('adding the section is not material, and asks nobody again', () => {
    const diff = diffRegistry(baseRegistry(), withSection());
    expect(diff.changes.map(shape)).toEqual([{ kind: 'subject_requests.added', classification: 'not_material', affects: ['subject-requests:changelog'] }]);
    expect(diff.reconsentRequired).toBe(false);
    expect(diff.versionIssues).toEqual([]);
  });

  it('removing the section needs a confirmation', () => {
    expect(changes(withSection(), baseRegistry())).toEqual([
      { kind: 'subject_requests.removed', classification: 'needs_confirmation', affects: ['subject-requests:confirmation'] },
    ]);
  });

  it('adding a type is not material; removing one needs a confirmation', () => {
    const accessOnly = withSection((_, requests) => (requests.types = ['access']));
    expect(changes(accessOnly, withSection())).toEqual([{ kind: 'subject_requests.type_added', classification: 'not_material', affects: ['subject-requests:changelog'] }]);
    expect(changes(withSection(), accessOnly)).toEqual([
      { kind: 'subject_requests.type_removed', classification: 'needs_confirmation', affects: ['subject-requests:confirmation'] },
    ]);
  });

  it('reordering the types is not a change', () => {
    expect(edit((requests) => requests.types.reverse())).toEqual([]);
  });

  it.each([
    ['2y', 'subject_requests.retention_shorter', 'not_material'],
    ['700d', 'subject_requests.retention_shorter', 'not_material'],
    ['5y', 'subject_requests.retention_longer', 'needs_confirmation'],
    ['1200d', 'subject_requests.retention_longer', 'needs_confirmation'],
    ['1096d', 'subject_requests.retention_changed', 'needs_confirmation'],
  ] as const)('retention 3y -> %s is %s (%s)', (retention, kind, classification) => {
    expect(edit((requests) => (requests.retention = retention)).map(({ kind, classification }) => ({ kind, classification }))).toEqual([{ kind, classification }]);
  });

  it('a provider for the requester email, added or changed, needs a confirmation; dropping it does not', () => {
    const declare = (registry: Registry) => registry.processors.push({ id: 'resend', name: 'Resend', country: 'US', transferMechanism: 'dpf' });
    const viaMailer = withSection((registry, requests) => {
      declare(registry);
      requests.requesterEmail = { processor: 'mailer' };
    });
    const viaResend = withSection((registry, requests) => {
      declare(registry);
      requests.requesterEmail = { processor: 'resend' };
    });
    const without = withSection(declare);
    expect(changes(without, viaMailer)).toEqual([
      { kind: 'subject_requests.requester_email_added', classification: 'needs_confirmation', affects: ['subject-requests:confirmation'] },
    ]);
    expect(changes(viaMailer, viaResend)).toEqual([
      { kind: 'subject_requests.requester_email_processor_changed', classification: 'needs_confirmation', affects: ['subject-requests:confirmation'] },
    ]);
    expect(changes(viaMailer, without)).toEqual([
      { kind: 'subject_requests.requester_email_removed', classification: 'not_material', affects: ['subject-requests:changelog'] },
    ]);
  });

  it('the endpoint moving is not material; the mailbox changing needs a confirmation', () => {
    expect(edit((requests) => (requests.endpoint = '/requests')).map((change) => change.classification)).toEqual(['not_material']);
    expect(edit((requests) => (requests.notify = 'dpo@example.com')).map((change) => change.classification)).toEqual(['needs_confirmation']);
  });

  it('a change to a processor only the section uses is attributed to the built-in purpose, which needs no version bump', () => {
    const before = withSection((registry, requests) => {
      registry.processors.push({ id: 'resend', name: 'Resend', country: 'US', transferMechanism: 'dpf' });
      requests.requesterEmail = { processor: 'resend' };
    });
    const after = structuredClone(before);
    after.processors.find((processor) => processor.id === 'resend')!.country = 'IE';
    const diff = diffRegistry(before, after);
    expect(diff.changes.map(shape)).toEqual([{ kind: 'processor.country_changed', classification: 'material', affects: ['subject-requests:notice_update'] }]);
    expect(diff.missingVersionBumps).toEqual([]);
    expect(diff.versionIssues).toEqual([]);
  });
});
