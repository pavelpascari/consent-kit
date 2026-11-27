import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseRegistry, type Registry } from '@consent-kit/schema';
import { describe, expect, it } from 'vitest';
import { buildOutputs, planWrites } from './build.ts';
import { renderCheck, renderDiff, renderValidationErrors } from './render.ts';
import { analyse, EMPTY_REVIEW, makeLock, type AnalysisInput } from './report.ts';

const parsed = parseRegistry(
  readFileSync(fileURLToPath(new URL('../../schema/fixtures/vacation-planner.registry.yaml', import.meta.url)), 'utf8'),
);
if (!parsed.ok) throw new Error('fixture must validate');
const released = parsed.registry;

function input(next: Registry, overrides: Partial<AnalysisInput> = {}): AnalysisInput {
  const first = analyse({ registryPath: 'r.yaml', lockPath: 'privacy.lock.json', parsed, lock: null, review: EMPTY_REVIEW });
  const lock = makeLock(first.policy!, first.report.policyHash!, 4, new Date('2026-01-02T03:04:05Z'));
  return { registryPath: 'r.yaml', lockPath: 'privacy.lock.json', parsed: { ok: true, registry: next }, lock, review: EMPTY_REVIEW, ...overrides };
}

function withPurpose(id: string, edit: (purpose: Registry['purposes'][number]) => void): Registry {
  const next = structuredClone(released);
  edit(next.purposes.find((purpose) => purpose.id === id)!);
  return next;
}

describe('analyse', () => {
  it('reports validation errors and nothing else', () => {
    const errors = [{ rule: 'schema/required' as const, path: '/controller', message: 'Missing "controller".' }];
    const { report, registry, diff } = analyse(input(released, { parsed: { ok: false, errors } }));
    expect(report.ok).toBe(false);
    expect(report.validationErrors).toEqual(errors);
    expect(report.revision).toEqual({ released: 4, pending: null });
    expect(registry).toBeUndefined();
    expect(diff).toBeUndefined();
  });

  it('keeps the revision when the registry equals the lock', () => {
    const { report } = analyse(input(released));
    expect(report).toMatchObject({ ok: true, unreleasedChanges: false, revision: { released: 4, pending: 4 }, changes: [] });
  });

  it('bumps the pending revision by one when a consent purpose changes materially', () => {
    const next = withPurpose('analytics', (purpose) => {
      purpose.dataCategories.push('device_id');
      purpose.version += 1;
    });
    const { report } = analyse(input(next));
    expect(report).toMatchObject({ ok: true, reconsentRequired: true, revision: { released: 4, pending: 5 } });
  });

  it('does not let an acknowledgement stand in for a version bump', () => {
    const next = withPurpose('analytics', (purpose) => purpose.dataCategories.push('device_id'));
    const key = analyse(input(next)).report.changes[0]!.key;
    const { report } = analyse(input(next, { review: { overrides: {}, acknowledged: [key] } }));
    expect(report.ok).toBe(false);
    expect(report.errors.map((finding) => finding.code)).toEqual(['version/missing_bump']);
  });

  it('stores the canonical registry in the lock, so its hash can be recomputed', () => {
    const lock = input(released).lock!;
    expect(lock).toMatchObject({ lockVersion: 1, revision: 4, releasedAt: '2026-01-02T03:04:05.000Z' });
    expect(analyse(input(released)).report.warnings).toEqual([]);
  });
});

describe('rendering', () => {
  it('omits the position of a validation error that has none', () => {
    const errors = [
      { rule: 'schema/required' as const, path: '', message: 'Missing "controller".' },
      { rule: 'schema/type' as const, path: '/version', message: 'Must be a number.', line: 3, column: 10 },
    ];
    const { report } = analyse(input(released, { parsed: { ok: false, errors } }));
    expect(renderValidationErrors(report)).toEqual([
      'r.yaml  schema/required  Missing "controller".',
      'r.yaml:3:10  schema/type  Must be a number.',
    ]);
    expect(renderCheck(report).at(-1)).toBe('check failed: 2 validation errors in r.yaml');
  });

  it('lists groups most severe first', () => {
    const next = withPurpose('analytics', (purpose) => {
      purpose.dataCategories.push('device_id');
      purpose.version += 1;
    });
    next.purposes.find((purpose) => purpose.id === 'essential')!.retention = '90d';
    const text = renderDiff(analyse(input(next)).report).join('\n');
    expect(text.indexOf('Material (')).toBeGreaterThan(-1);
    expect(text.indexOf('Material (')).toBeLessThan(text.indexOf('Not material:'));
  });
});

describe('build outputs', () => {
  it('are the same for the same input and sorted by name', () => {
    const options = { revision: 3, guardMode: 'record' as const };
    const outputs = buildOutputs(released, options);
    expect(outputs).toEqual(buildOutputs(structuredClone(released), options));
    expect(Object.keys(outputs)).toEqual([...Object.keys(outputs)].sort());
  });

  it('are planned as created, updated or unchanged', () => {
    const disk: Record<string, string> = { a: 'same', b: 'old' };
    expect(planWrites({ a: 'same', b: 'new', c: 'x' }, (name) => disk[name] ?? null)).toEqual([
      { name: 'a', status: 'unchanged' },
      { name: 'b', status: 'updated' },
      { name: 'c', status: 'created' },
    ]);
  });
});
