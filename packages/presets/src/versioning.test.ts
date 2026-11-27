import { describe, expect, it } from 'vitest';
import { diffRegistry, resolvePresets, type PresetDefinition, type RegistrySource } from '@consent-kit/schema';
import { acmeAnalytics, bumpBetween, catalogue, checkCatalogueHistory, checkPresetBump } from './index.ts';

/** A later version of the acme preset, edited by `change`. */
function next(version: string, change: (preset: PresetDefinition) => void, from: PresetDefinition = acmeAnalytics): PresetDefinition {
  const preset = structuredClone(from);
  preset.version = version;
  change(preset);
  return preset;
}

const cookie = (preset: PresetDefinition) => preset.artefacts.find((entry) => entry.declares.id === 'acme_id')!.declares as Extract<PresetDefinition['artefacts'][number]['declares'], { kind: 'cookie' }>;

describe('bumpBetween', () => {
  it('names the step between two versions', () => {
    expect(bumpBetween('1.0.0', '1.0.1')).toBe('patch');
    expect(bumpBetween('1.0.9', '1.1.0')).toBe('minor');
    expect(bumpBetween('1.4.2', '2.0.0')).toBe('major');
    expect(bumpBetween('1.0.0', '1.0.0')).toBe('none');
    expect(bumpBetween('2.0.0', '1.9.9')).toBe('none');
  });
});

describe('checkPresetBump', () => {
  it('needs only a patch when nothing a registry receives changed', () => {
    const check = checkPresetBump(acmeAnalytics, next('1.0.1', (preset) => {
      preset.artefacts[0]!.note = 'Re-read.';
      preset.fixture.note = 'Changed wording.';
    }));
    expect(check).toMatchObject({ preset: 'acme-analytics', from: '1.0.0', to: '1.0.1', actual: 'patch', required: 'patch', sufficient: true, changes: [] });
  });

  it('needs a major bump for a longer cookie lifetime: material under the material-change rule', () => {
    const longer = (preset: PresetDefinition) => {
      cookie(preset).duration = '365d';
    };
    const minor = checkPresetBump(acmeAnalytics, next('1.1.0', longer));
    expect(minor).toMatchObject({ actual: 'minor', required: 'major', sufficient: false });
    expect(minor.reasons[0]).toMatch(/^major: .*artefacts\.acme_id\.duration.* is (material|needs_review)$/);
    expect(checkPresetBump(acmeAnalytics, next('2.0.0', longer))).toMatchObject({ actual: 'major', required: 'major', sufficient: true });
  });

  it('needs a major bump for a new cookie and for a new origin', () => {
    const newCookie = checkPresetBump(acmeAnalytics, next('1.0.1', (preset) => {
      preset.artefacts.push({ declares: { id: 'acme_session', kind: 'cookie', name: '_acme_session', duration: 'session', purposes: ['analytics'] }, source: 'examples/static-site/vendor/analytics.js', verified: true, checkedOn: '2026-11-27' });
    }));
    expect(newCookie).toMatchObject({ required: 'major', sufficient: false });
    const newOrigin = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      preset.artefacts.push({ declares: { id: 'acme_cdn', kind: 'endpoint', url: 'https://cdn.acme.example/v2', purposes: ['analytics'] }, source: 'examples/static-site/vendor/analytics.js', verified: true, checkedOn: '2026-11-27' });
    }));
    expect(newOrigin).toMatchObject({ required: 'major', sufficient: false });
  });

  it('needs a minor bump for a change that is not material, such as a shorter lifetime or reformatted text', () => {
    const shorter = checkPresetBump(acmeAnalytics, next('1.0.1', (preset) => {
      cookie(preset).duration = '30d';
    }));
    expect(shorter.changes.length).toBeGreaterThan(0);
    expect(shorter).toMatchObject({ actual: 'patch', required: 'minor', sufficient: false });
    const formatting = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      cookie(preset).description!.de = `  ${cookie(preset).description!.de}  `;
    }));
    expect(formatting.changes.map((change) => [change.path, change.classification])).toEqual([['artefacts.acme_id.description.de', 'needs_confirmation']]);
    expect(formatting).toMatchObject({ required: 'minor', sufficient: true });
  });

  it('needs a major bump for reworded text: the rule treats what the visitor is told as material until reviewed', () => {
    const german = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      cookie(preset).description!.de = 'Zufällige Kennung, mit der wiederkehrende Besucher gezählt werden.';
    }));
    expect(german.changes.map((change) => change.path)).toEqual(['artefacts.acme_id.description.de']);
    expect(german).toMatchObject({ required: 'major', sufficient: false });
  });

  it('needs a major bump when registries written for the old version stop resolving', () => {
    const required = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      delete preset.parameters.origin!.default;
    }));
    expect(required).toMatchObject({ required: 'major', sufficient: false });
    expect(required.reasons).toContain('major: parameter "origin" is now required: registries that do not set it stop resolving');

    const renamed = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      preset.artefacts[0]!.declares.id = 'acme_tag';
      preset.fixture.expect[0] = 'acme_tag';
    }));
    expect(renamed.reasons).toContain('major: default id "acme_script" is gone: renames, excludes and overrides that refer to it stop resolving');

    const slot = checkPresetBump(acmeAnalytics, next('1.1.0', (preset) => {
      preset.purposes.replay = { description: 'session replay' };
    }));
    expect(slot.reasons).toContain('major: purpose slot "replay" is new: registries must map it');
    expect(slot.sufficient).toBe(false);
  });

  it('never accepts a version that did not move forward when something changed', () => {
    expect(checkPresetBump(acmeAnalytics, next('1.0.0', (preset) => {
      preset.summary = 'Other.';
    }))).toMatchObject({ actual: 'none', required: 'patch', sufficient: false });
    expect(checkPresetBump(acmeAnalytics, acmeAnalytics)).toMatchObject({ actual: 'none', required: 'none', sufficient: true });
  });
});

describe('checkCatalogueHistory', () => {
  it('compares each version with the one before it, per preset', () => {
    const v101 = next('1.0.1', (preset) => {
      preset.summary = 'Reworded.';
    });
    const v200 = next('2.0.0', (preset) => {
      cookie(preset).duration = '365d';
    }, v101);
    const v201 = next('2.0.1', (preset) => {
      cookie(preset).duration = '400d';
    }, v200);
    const checks = checkCatalogueHistory([v201, acmeAnalytics, v200, v101, ...catalogue.filter((preset) => preset.id !== 'acme-analytics')]);
    expect(checks.map((check) => [check.preset, check.from, check.to, check.required, check.sufficient])).toEqual([
      ['acme-analytics', '1.0.0', '1.0.1', 'patch', true],
      ['acme-analytics', '1.0.1', '2.0.0', 'major', true],
      ['acme-analytics', '2.0.0', '2.0.1', 'major', false],
    ]);
  });

  it('holds for every version history in the built-in catalogue', () => {
    const insufficient = checkCatalogueHistory(catalogue).filter((check) => !check.sufficient);
    expect(insufficient.map((check) => `${check.preset} ${check.from} -> ${check.to}: needs ${check.required}\n${check.reasons.join('\n')}`)).toEqual([]);
  });
});

describe('upgrading a preset in a project', () => {
  it('shows up in the registry diff as ordinary classified changes of the expanded entries', () => {
    const v2 = next('2.0.0', (preset) => {
      cookie(preset).duration = '365d';
    });
    const project = (version: number): RegistrySource => ({
      version: 1,
      controller: { name: 'Example', contact: 'privacy@example.org', dpo: false, supervisoryAuthority: { name: 'Example Data Protection Authority' } },
      locales: ['en'],
      defaultLocale: 'en',
      purposes: [{ id: 'stats', version: 1, basis: 'consent', title: { en: 'Statistics' }, description: { en: 'Counts page views to see which pages are read.' }, dataCategories: [], retention: '90d', automatedDecisionMaking: false, dataSubjects: ['visitors'] }],
      processors: [],
      artefacts: [],
      collectionPoints: [],
      presets: [{ use: 'acme-analytics', version, purpose: 'stats' }],
    });
    const released = resolvePresets(project(1), [acmeAnalytics, v2]);
    const upgraded = resolvePresets(project(2), [acmeAnalytics, v2]);
    if (!released.ok || !upgraded.ok) throw new Error('unresolved');
    // What `consent-kit release` stores in the lock is the expanded registry, so this is the CLI's diff.
    const diff = diffRegistry(released.registry, upgraded.registry);
    expect(diff.changes.map((change) => change.path)).toEqual(['artefacts.acme_id.duration']);
    expect(diff.changes[0]).toMatchObject({ before: '90d', after: '365d' });
    expect(diff.purposesNeedingBump).toEqual(['stats']);
    expect(diff.missingVersionBumps).toEqual(['stats']);
    // Staying on major 1 changes nothing.
    expect(diffRegistry(released.registry, (resolvePresets(project(1), [v2, acmeAnalytics]) as typeof released).registry).changes).toEqual([]);
  });
});
