import type { ValidationError } from '../errors.ts';
import { registrySchema } from '../schema.ts';
import type { Artefact, LocalizedText, Processor, Registry, RegistrySource } from '../types.ts';
import type {
  AppliedPreset,
  OverrideRecord,
  PresetCatalogue,
  PresetDefinition,
  PresetParameter,
  PresetReport,
  PresetWarning,
} from './types.ts';

export type PresetResolution =
  | ({ ok: true; registry: Registry } & PresetReport)
  | { ok: false; errors: ValidationError[] };

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const PLACEHOLDER = /\$\{([A-Za-z0-9_]+)\}/g;

type Json = Record<string, unknown>;
const definitions = registrySchema.definitions as unknown as Record<string, { properties: Json }>;
const PROCESSOR_FIELDS = Object.keys(definitions.processor!.properties).filter((field) => field !== 'id');
const artefactFields = (kind: string) =>
  Object.keys(definitions[`${kind}Artefact`]!.properties).filter((field) => field !== 'id' && field !== 'kind');

/** Parses "1.2.3". Null for anything else. */
export function parseSemver(version: string): [number, number, number] | null {
  const match = SEMVER.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Ascending semver order. Versions that do not parse sort first. */
export function compareSemver(a: string, b: string): number {
  const [x, y] = [parseSemver(a) ?? [-1, -1, -1], parseSemver(b) ?? [-1, -1, -1]];
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

/** The definition a `use` / `version` pair selects: the newest of a major, or the exact version. */
export function selectPreset(catalogue: PresetCatalogue, id: string, version: number | string): PresetDefinition | undefined {
  const versions = catalogue.filter((preset) => preset.id === id).sort((a, b) => compareSemver(b.version, a.version));
  if (typeof version === 'number') return versions.find((preset) => parseSemver(preset.version)?.[0] === version);
  return versions.find((preset) => preset.version === version);
}

/** Replaces `${name}` in every string of a JSON-like value. Unknown names are collected in `missing`. */
function substitute<T>(value: T, parameters: Record<string, string>, missing: Set<string>): T {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER, (whole, name: string) => {
      if (Object.hasOwn(parameters, name)) return parameters[name] as string;
      missing.add(name);
      return whole;
    }) as T;
  }
  if (Array.isArray(value)) return value.map((item) => substitute(item, parameters, missing)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, parameters, missing)])) as T;
  }
  return value;
}

/** Fills a fixture's or snippet's `${parameter}` placeholders. Unknown placeholders are left as written. */
export function fillPlaceholders(text: string, parameters: Record<string, string>): string {
  return substitute(text, parameters, new Set());
}

function parameterProblem(spec: PresetParameter, value: string): string | undefined {
  if (spec.type === 'origin') {
    let url: URL | undefined;
    try {
      url = new URL(value);
    } catch {
      // reported below
    }
    if (!url || !/^https?:$/.test(url.protocol) || url.origin !== value) {
      return 'must be an origin: scheme, host and optional port, without a path or trailing slash (e.g. "https://stats.example.org")';
    }
  }
  if (spec.type === 'host' && !HOST.test(value)) return 'must be a host name such as "example.org", without scheme or path';
  if (spec.pattern !== undefined) {
    let matches = false;
    try {
      matches = new RegExp(spec.pattern).test(value);
    } catch {
      // A broken pattern in the catalogue accepts nothing; the catalogue's own tests catch it.
    }
    if (!matches) return `must match /${spec.pattern}/ (e.g. "${spec.example}")`;
  }
  return undefined;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const list = (values: Iterable<string>) => [...values].map((value) => `"${value}"`).join(', ') || '(none)';

/**
 * Expands the `presets` list of a registry source into ordinary processors and
 * artefacts, appended after the hand-written ones. Pure; never throws.
 *
 * Expects a source that already passed the JSON Schema. The result is a plain
 * `Registry` (no `presets` key) that still has to pass the ordinary validation:
 * an override can make an entry invalid like any hand-written one.
 *
 * `applied` says which preset and version every expanded entry came from;
 * `overrides` lists every local deviation from a documented default.
 */
export function resolvePresets(source: RegistrySource, catalogue: PresetCatalogue): PresetResolution {
  const { presets: uses = [], ...rest } = source;
  const registry: Registry = { ...rest, processors: [...source.processors], artefacts: [...source.artefacts] };
  const errors: ValidationError[] = [];
  const warnings: PresetWarning[] = [];
  const applied: AppliedPreset[] = [];
  const overrides: OverrideRecord[] = [];

  const purposes = new Map(source.purposes.map((purpose) => [purpose.id, purpose]));
  const owner = { processors: new Map<string, string>(), artefacts: new Map<string, string>() };
  source.processors.forEach((entry, index) => owner.processors.set(entry.id, `/processors/${index}`));
  source.artefacts.forEach((entry, index) => owner.artefacts.set(entry.id, `/artefacts/${index}`));

  uses.forEach((use, index) => {
    const path = `/presets/${index}`;
    const before = errors.length;
    const report = (rule: ValidationError['rule'], at: string, message: string) => errors.push({ rule, path: at, message });

    // --- which preset ------------------------------------------------------
    const known = [...new Set(catalogue.map((preset) => preset.id))].sort();
    const versions = catalogue.filter((preset) => preset.id === use.use).map((preset) => preset.version).sort(compareSemver);
    if (versions.length === 0) {
      report('preset/unknown', `${path}/use`, `There is no preset "${use.use}". Known presets: ${list(known)}. Check the spelling, or declare the tool by hand under processors and artefacts.`);
      return;
    }
    const versionOk = typeof use.version === 'number' ? Number.isInteger(use.version) && use.version >= 0 : parseSemver(use.version) !== null;
    const preset = versionOk ? selectPreset(catalogue, use.use, use.version) : undefined;
    if (!preset) {
      const what = versionOk
        ? `Preset "${use.use}" has no version ${JSON.stringify(use.version)}.`
        : `${JSON.stringify(use.version)} is not a preset version.`;
      report('preset/unknown', `${path}/version`, `${what} Use a major version (e.g. ${parseSemver(versions[versions.length - 1]!)?.[0] ?? 1}) or an exact one; available: ${versions.join(', ')}.`);
      return;
    }
    const label = `Preset "${preset.id}@${preset.version}"`;

    // --- purposes ----------------------------------------------------------
    const slots = Object.keys(preset.purposes);
    const mapping: Record<string, string> = {};
    if (use.purpose !== undefined && use.purposes !== undefined) {
      report('preset/purpose', `${path}/purpose`, `${label}: set either "purpose" or "purposes", not both.`);
    } else if (use.purpose !== undefined) {
      if (slots.length === 1) mapping[slots[0]!] = use.purpose;
      else report('preset/purpose', `${path}/purpose`, `${label} has ${slots.length} purpose slots (${list(slots)}), so "purpose" is ambiguous. Map each one under "purposes", e.g. purposes: { ${slots[0]}: <your purpose id> }.`);
    } else {
      for (const [slot, purposeId] of Object.entries(use.purposes ?? {})) {
        if (slots.includes(slot)) mapping[slot] = purposeId;
        else report('preset/purpose', `${path}/purposes/${slot}`, `${label} has no purpose slot "${slot}". Its slots are: ${list(slots)}.`);
      }
    }
    if (errors.length === before) {
      for (const slot of slots) {
        const purposeId = mapping[slot];
        const slotPath = use.purpose !== undefined ? `${path}/purpose` : `${path}/purposes/${slot}`;
        if (purposeId === undefined) {
          report('preset/purpose', path, `${label} needs a purpose for "${slot}" (${preset.purposes[slot]!.description}). ${slots.length === 1 ? 'Set "purpose"' : `Add ${slot} under "purposes"`} to the id of one of your purposes: ${list(purposes.keys())}.`);
          continue;
        }
        const purpose = purposes.get(purposeId);
        if (!purpose) {
          report('preset/purpose', slotPath, `${label} is bound to purpose "${purposeId}", which is not declared. Declare it under purposes, or use one of: ${list(purposes.keys())}.`);
          continue;
        }
        const expected = preset.purposes[slot]!.expectedBasis;
        if (expected !== undefined && purpose.basis !== expected) {
          warnings.push({
            code: 'preset/basis-mismatch',
            path: slotPath,
            message: `${label}: slot "${slot}" is bound to purpose "${purposeId}", whose basis is "${purpose.basis}"; the preset expects "${expected}"${preset.purposes[slot]!.basisReason ? ` (${preset.purposes[slot]!.basisReason})` : ''}. The lawful basis is your decision; confirm it is the right one.`,
          });
        }
      }
    }

    // --- parameters --------------------------------------------------------
    const parameters: Record<string, string> = {};
    for (const name of Object.keys(use.with ?? {})) {
      if (!Object.hasOwn(preset.parameters, name)) {
        report('preset/parameter', `${path}/with/${name}`, `${label} has no parameter "${name}". Its parameters are: ${list(Object.keys(preset.parameters))}.`);
      }
    }
    for (const [name, spec] of Object.entries(preset.parameters)) {
      const given = use.with?.[name];
      const value = given === undefined ? spec.default : String(given);
      if (value === undefined) {
        report('preset/parameter', use.with ? `${path}/with` : path, `${label} needs the parameter "${name}" (${spec.description}). Add it under "with", e.g. with: { ${name}: ${spec.example} }.`);
        continue;
      }
      const problem = parameterProblem(spec, value);
      if (problem !== undefined) report('preset/parameter', `${path}/with/${name}`, `${label}: parameter "${name}" is ${JSON.stringify(value)} but ${problem}.`);
      parameters[name] = value;
    }

    // --- ids, exclude, overrides refer to default ids ------------------------
    const defaultProcessorId = preset.processor.declares.id;
    const artefactIds = preset.artefacts.map((entry) => entry.declares.id);
    const renamed = (defaultId: string) => use.ids?.[defaultId] ?? defaultId;
    const artefactHint = `Its artefacts are: ${list(artefactIds)}.`;
    for (const defaultId of Object.keys(use.ids ?? {})) {
      if (defaultId !== defaultProcessorId && !artefactIds.includes(defaultId)) {
        report('preset/override', `${path}/ids/${defaultId}`, `${label} declares nothing with the id "${defaultId}", so it cannot be renamed. Its processor is "${defaultProcessorId}". ${artefactHint}`);
      }
    }
    (use.exclude ?? []).forEach((defaultId, position) => {
      if (!artefactIds.includes(defaultId)) report('preset/override', `${path}/exclude/${position}`, `${label} has no artefact "${defaultId}" to exclude. ${artefactHint}`);
    });
    for (const defaultId of Object.keys(use.overrides?.artefacts ?? {})) {
      if (!artefactIds.includes(defaultId)) {
        report('preset/override', `${path}/overrides/artefacts/${defaultId}`, `${label} has no artefact "${defaultId}" to override. Overrides are keyed by the preset's default ids. ${artefactHint}`);
      } else if (use.exclude?.includes(defaultId)) {
        report('preset/override', `${path}/overrides/artefacts/${defaultId}`, `${label}: artefact "${defaultId}" is both excluded and overridden. Remove one of the two.`);
      }
    }

    /** Applies the overrides of one entry and records them. Returns the entry as the project declares it. */
    const override = <T extends { id: string }>(
      target: OverrideRecord['target'],
      documented: T,
      defaultId: string,
      changes: Record<string, unknown> | undefined,
      fields: readonly string[],
      at: string,
      sourceOf: (field: string) => string | undefined,
    ): T => {
      const result = { ...documented } as Record<string, unknown>;
      for (const [field, local] of Object.entries(changes ?? {})) {
        if (field === 'id' || field === 'kind') {
          report('preset/override', `${at}/${field}`, `${label}: "${field}" of "${defaultId}" cannot be overridden. ${field === 'id' ? `Rename it under "ids" instead: ids: { ${defaultId}: <your id> }.` : 'An artefact of another kind is another artefact; declare it by hand.'}`);
          continue;
        }
        if (!fields.includes(field)) {
          report('preset/override', `${at}/${field}`, `${label}: "${field}" is not a field of ${target} "${defaultId}". Its fields are: ${fields.join(', ')}.`);
          continue;
        }
        const was = result[field];
        const now = local === null ? undefined : local;
        if (same(was, now)) {
          warnings.push({ code: 'preset/redundant-override', path: `${at}/${field}`, message: `${label}: the override of "${field}" on "${defaultId}" equals the preset's own value. Remove it.` });
          continue;
        }
        if (now === undefined) delete result[field];
        else result[field] = now;
        overrides.push({ index, preset: preset.id, version: preset.version, target, id: documented.id, defaultId, change: 'field', field, documented: was, local: now, source: sourceOf(field) });
      }
      return result as T;
    };

    const missing = new Set<string>();

    // --- processor ---------------------------------------------------------
    const processorId = renamed(defaultProcessorId);
    const documentedProcessor: Processor = { ...substitute(preset.processor.declares, parameters, missing), id: processorId };
    const processor = override('processor', documentedProcessor, defaultProcessorId, use.overrides?.processor, PROCESSOR_FIELDS, `${path}/overrides/processor`, (field) =>
      preset.processor.facts[field as keyof typeof preset.processor.facts]?.source,
    );

    // --- artefacts ---------------------------------------------------------
    const artefacts: Artefact[] = [];
    const trace: AppliedPreset['artefacts'] = [];
    for (const entry of preset.artefacts) {
      const defaultId = entry.declares.id;
      const id = renamed(defaultId);
      if (use.exclude?.includes(defaultId)) {
        overrides.push({ index, preset: preset.id, version: preset.version, target: 'artefact', id, defaultId, change: 'excluded', source: entry.source });
        continue;
      }
      const documented = substitute(entry.declares, parameters, missing);
      const bound = [...new Set(documented.purposes.map((slot) => mapping[slot]).filter((purposeId): purposeId is string => purposeId !== undefined))];
      const artefact: Artefact = { ...documented, id, purposes: bound, processor: processorId };
      const description = localize(documented.description, source.locales);
      if (description) artefact.description = description;
      else {
        delete artefact.description;
        if (documented.description !== undefined) {
          const absent = source.locales.filter((locale) => !(locale in documented.description!));
          warnings.push({ code: 'preset/missing-locale', path, message: `${label} has no ${list(absent)} description for artefact "${defaultId}", so the artefact has none. Supply one: overrides: { artefacts: { ${defaultId}: { description: { ... } } } }.` });
        }
      }
      artefacts.push(override('artefact', artefact, defaultId, use.overrides?.artefacts?.[defaultId], artefactFields(artefact.kind), `${path}/overrides/artefacts/${defaultId}`, () => entry.source));
      trace.push({ id, defaultId });
    }
    for (const name of missing) {
      // A declared parameter without a value was already reported above.
      if (Object.hasOwn(preset.parameters, name)) continue;
      report('preset/parameter', path, `${label} refers to a parameter "${name}" that it does not define. This is a fault in the preset, not in your registry; please report it.`);
    }

    // --- collisions --------------------------------------------------------
    const where = `${path} (preset "${preset.id}")`;
    const claim = (section: 'processors' | 'artefacts', id: string, defaultId: string) => {
      const taken = owner[section].get(id);
      if (taken === undefined) {
        owner[section].set(id, where);
        return;
      }
      const noun = section === 'processors' ? 'processor' : 'artefact';
      report('preset/id-collision', path, `${label} declares the ${noun} "${id}", but ${taken} already uses that id. A preset declares its tool completely: remove the hand-written entry, or keep both by renaming the preset's: ids: { ${defaultId}: <another id> }.`);
    };
    claim('processors', processorId, defaultProcessorId);
    trace.forEach((entry) => claim('artefacts', entry.id, entry.defaultId));

    if (errors.length > before) return;
    registry.processors.push(processor);
    registry.artefacts.push(...artefacts);
    applied.push({
      index,
      preset: preset.id,
      version: preset.version,
      status: preset.status,
      synthetic: preset.synthetic === true,
      parameters,
      purposes: mapping,
      processor: { id: processorId, defaultId: defaultProcessorId },
      artefacts: trace,
      unverified: [
        ...Object.entries(preset.processor.facts).filter(([, fact]) => !fact.verified).map(([field]) => `processor.${field}`),
        ...preset.artefacts.filter((entry) => !entry.verified).map((entry) => entry.declares.id),
      ],
    });
  });

  return errors.length > 0 ? { ok: false, errors } : { ok: true, registry, applied, overrides, warnings };
}

/** The preset's texts for exactly the registry's locales, or undefined when one is missing. */
function localize(text: LocalizedText | undefined, locales: readonly string[]): LocalizedText | undefined {
  if (text === undefined || locales.some((locale) => !(locale in text))) return undefined;
  return Object.fromEntries(locales.map((locale) => [locale, text[locale] as string]));
}

/** The preset use an expanded processor or artefact came from, or undefined for a hand-written entry. */
export function presetOrigin(applied: readonly AppliedPreset[], section: 'processors' | 'artefacts', id: string): AppliedPreset | undefined {
  return applied.find((entry) => (section === 'processors' ? entry.processor.id === id : entry.artefacts.some((artefact) => artefact.id === id)));
}
