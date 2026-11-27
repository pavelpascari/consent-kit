import {
  compareSemver,
  diffRegistry,
  isMaterial,
  parseSemver,
  type Change,
  type PresetCatalogue,
  type PresetDefinition,
} from '@consent-kit/schema';
import { adoptPreset } from './host.ts';

export type Bump = 'none' | 'patch' | 'minor' | 'major';

const RANK: Record<Bump, number> = { none: 0, patch: 1, minor: 2, major: 3 };

export interface BumpCheck {
  preset: string;
  from: string;
  to: string;
  /** The bump the two version numbers amount to. */
  actual: Bump;
  /** The smallest bump the difference between the two definitions needs. */
  required: Bump;
  /** `actual` is at least `required`. */
  sufficient: boolean;
  /** One line per reason for `required`, most severe first. */
  reasons: string[];
  /** The classified changes between the two expansions (`diffRegistry`). */
  changes: Change[];
}

/** The bump between two semver strings; `none` when `to` is not newer. */
export function bumpBetween(from: string, to: string): Bump {
  const [a, b] = [parseSemver(from), parseSemver(to)];
  if (!a || !b || compareSemver(from, to) >= 0) return 'none';
  if (b[0] > a[0]) return 'major';
  return b[1] > a[1] ? 'minor' : 'patch';
}

/**
 * Says whether the version step from `previous` to `next` is big enough for
 * what changed between them (spec 4b):
 *
 *  - major: a project that upgrades would see a change that is material under
 *    the material-change rule (the two versions are expanded into registries
 *    and compared with `diffRegistry`: any `material` or `needs_review` change),
 *    or could no longer resolve the preset as written (a new required
 *    parameter, a removed parameter, a new or removed purpose slot, a removed
 *    or renamed default id).
 *  - minor: any other change to what a project's registry ends up containing.
 *  - patch: the expansion is identical (sources, notes, verification state,
 *    fixture, wording of the summary).
 */
export function checkPresetBump(previous: PresetDefinition, next: PresetDefinition): BumpCheck {
  const reasons: { bump: Bump; text: string }[] = [];
  const need = (bump: Bump, text: string) => reasons.push({ bump, text });

  // --- can a project that adopted `previous` still resolve `next`? -----------
  const names = (record: Record<string, unknown>) => Object.keys(record);
  for (const slot of names(previous.purposes)) {
    if (!(slot in next.purposes)) need('major', `purpose slot "${slot}" was removed: registries that map it stop resolving`);
  }
  for (const slot of names(next.purposes)) {
    if (!(slot in previous.purposes)) need('major', `purpose slot "${slot}" is new: registries must map it`);
  }
  for (const name of names(previous.parameters)) {
    if (!(name in next.parameters)) need('major', `parameter "${name}" was removed: registries that set it stop resolving`);
  }
  for (const [name, spec] of Object.entries(next.parameters)) {
    const before = previous.parameters[name];
    if (spec.default === undefined && (before === undefined || before.default !== undefined)) {
      need('major', `parameter "${name}" is now required: registries that do not set it stop resolving`);
    }
  }
  const ids = (preset: PresetDefinition) => [preset.processor.declares.id, ...preset.artefacts.map((entry) => entry.declares.id)];
  const nextIds = new Set(ids(next));
  for (const id of ids(previous)) {
    if (!nextIds.has(id)) need('major', `default id "${id}" is gone: renames, excludes and overrides that refer to it stop resolving`);
  }

  // --- what would a project's diff show? ------------------------------------
  // Same parameter values on both sides, so only the definitions differ.
  const values = (preset: PresetDefinition) =>
    Object.fromEntries(Object.entries(preset.parameters).map(([name, spec]) => [name, previous.parameters[name]?.example ?? next.parameters[name]?.example ?? spec.example]));
  // Every locale either version has a text in, so a changed or dropped translation shows up too.
  const locales = ['en', ...new Set([previous, next].flatMap((preset) => preset.artefacts.flatMap((entry) => Object.keys(entry.declares.description ?? {}))).filter((locale) => locale !== 'en'))];
  const before = adoptPreset(previous, { with: values(previous), locales });
  const after = adoptPreset(next, { with: values(next), locales });
  const { changes } = diffRegistry(before, after);
  for (const change of changes) {
    need(isMaterial(change.classification) ? 'major' : 'minor', `${change.key} is ${change.classification}`);
  }
  if (changes.length === 0 && JSON.stringify(before) !== JSON.stringify(after)) need('minor', 'the expanded registry differs');
  if (reasons.length === 0 && JSON.stringify({ ...previous, version: '' }) !== JSON.stringify({ ...next, version: '' })) {
    need('patch', 'only documentation (sources, notes, verification, fixture) changed');
  }

  reasons.sort((a, b) => RANK[b.bump] - RANK[a.bump]);
  const required = reasons[0]?.bump ?? 'none';
  const actual = bumpBetween(previous.version, next.version);
  return {
    preset: next.id,
    from: previous.version,
    to: next.version,
    actual,
    required,
    sufficient: RANK[actual] >= RANK[required],
    reasons: reasons.map((reason) => `${reason.bump}: ${reason.text}`),
    changes,
  };
}

/**
 * Checks every consecutive pair of versions of every preset in a catalogue.
 * A catalogue is sound when every result is `sufficient`.
 */
export function checkCatalogueHistory(catalogue: PresetCatalogue): BumpCheck[] {
  const checks: BumpCheck[] = [];
  for (const id of new Set(catalogue.map((preset) => preset.id))) {
    const versions = catalogue.filter((preset) => preset.id === id).sort((a, b) => compareSemver(a.version, b.version));
    for (let index = 1; index < versions.length; index++) {
      checks.push(checkPresetBump(versions[index - 1] as PresetDefinition, versions[index] as PresetDefinition));
    }
  }
  return checks;
}
