import type { Artefact, LawfulBasis, Processor } from '../types.ts';

/**
 * Where one documented fact comes from. Vendor facts are never written from
 * memory: `source` is the page of the vendor's own documentation that states it.
 */
export interface PresetFact {
  /** URL of the vendor documentation that states the fact. (Synthetic presets: a path in this repository.) */
  source: string;
  /** True when a person or tool read `source` and found the fact there, on `checkedOn`. */
  verified: boolean;
  /** ISO date (YYYY-MM-DD) of the last time `source` was read. Required when `verified`. */
  checkedOn?: string;
  /** What exactly was (or could not be) confirmed. Required when not `verified`. */
  note?: string;
}

export interface PresetParameter {
  description: string;
  /**
   * `origin`: scheme, host and optional port, no path ("https://stats.example.org").
   * `host`: a bare host name. `string`: anything matching `pattern` (when given).
   */
  type: 'string' | 'origin' | 'host';
  /** RegExp source the value must match. */
  pattern?: string;
  /** Used when the project gives no value. Without it the parameter is required. */
  default?: string;
  /** A valid value, for documentation and for expanding the preset in tests. */
  example: string;
}

/** A role the preset's artefacts play, which the project binds to one of its own purposes. */
export interface PresetPurposeSlot {
  description: string;
  /**
   * The lawful basis the artefacts in this slot normally need, when there is
   * one to expect (e.g. `consent` for a tag that stores an identifier on the
   * device). Binding the slot to a purpose with another basis is a warning,
   * never an error: the basis is the project's decision.
   */
  expectedBasis?: LawfulBasis;
  /** Why `expectedBasis` is expected. Shown in the warning. */
  basisReason?: string;
}

/** One artefact of the tool, with the documentation it was taken from. */
export interface PresetArtefact extends PresetFact {
  /**
   * The artefact as it is written into the registry, with three differences:
   * `id` is the default id, `purposes` lists purpose SLOTS of this preset, and
   * `processor` is left out (it is always the preset's processor). String
   * values may contain `${parameter}` placeholders.
   */
  declares: Artefact;
}

/** How to load the tool on an otherwise empty page, and what it is then expected to do. */
export interface PresetFixture {
  /** Parameter values for the run. Every required parameter must be present. */
  with: Record<string, string>;
  /** HTML placed in the page's `<head>`. May contain `${parameter}` placeholders. */
  head: string;
  /** HTML placed in the page's `<body>`. */
  body?: string;
  /** Default ids of the artefacts a plain page view must produce. */
  expect: string[];
  /**
   * The last run against the vendor. `null`: never run. A preset stays
   * `draft` until a run against the live vendor passed.
   */
  lastRun: { date: string; against: 'live' | 'offline'; result: 'pass' | 'fail' } | null;
  note?: string;
}

/** One version of one preset: a complete, sourced declaration of a third-party tool. */
export interface PresetDefinition {
  /** Catalogue id, e.g. "plausible". */
  id: string;
  /** Semver, "MAJOR.MINOR.PATCH". A change that is material under the material-change rule is a major bump. */
  version: string;
  /**
   * `draft` until every fact is verified and the fixture has run green against
   * the live vendor; `verified` after.
   */
  status: 'draft' | 'verified';
  /** True for presets of a vendor that does not exist (the example site's fake vendor). */
  synthetic?: boolean;
  name: string;
  summary: string;
  /** The vendor's documentation home. */
  docs: string;
  parameters: Record<string, PresetParameter>;
  /** Purpose slots by name. At least one. */
  purposes: Record<string, PresetPurposeSlot>;
  processor: {
    /** `id` is the default processor id. String values may contain placeholders. */
    declares: Processor;
    /** One fact per declared field other than `id` and `name`. */
    facts: Partial<Record<Exclude<keyof Processor, 'id' | 'name'>, PresetFact>>;
  };
  artefacts: PresetArtefact[];
  /** Documented statements that are not artefacts, e.g. "sets no cookies". */
  statements?: (PresetFact & { text: string })[];
  fixture: PresetFixture;
}

/** Every version of every known preset. Order does not matter. */
export type PresetCatalogue = readonly PresetDefinition[];

/** Where one expanded processor or artefact came from. */
export interface AppliedPreset {
  /** Index into the registry's `presets` list. */
  index: number;
  preset: string;
  /** The exact version that was expanded. */
  version: string;
  status: PresetDefinition['status'];
  synthetic: boolean;
  /** Parameter values after defaults. */
  parameters: Record<string, string>;
  /** Purpose slot to project purpose id. */
  purposes: Record<string, string>;
  processor: { id: string; defaultId: string };
  /** The artefacts written into the registry, in order. */
  artefacts: { id: string; defaultId: string }[];
  /** Default ids of the processor (by field: "processor.country") and artefacts whose facts are not verified. */
  unverified: string[];
}

/** One local deviation from a preset's documented default. */
export interface OverrideRecord {
  /** Index into the registry's `presets` list. */
  index: number;
  preset: string;
  version: string;
  target: 'processor' | 'artefact';
  /** The id in the expanded registry (for an excluded artefact: the id it would have had). */
  id: string;
  defaultId: string;
  /** `field`: one field differs. `excluded`: the artefact is documented but not declared here. */
  change: 'field' | 'excluded';
  /** Set for `field`. */
  field?: string;
  /** The preset's value (after parameters). Undefined when the preset does not set the field. */
  documented?: unknown;
  /** The project's value. Undefined when the field was removed. */
  local?: unknown;
  /** The vendor documentation behind the documented default. */
  source?: string;
}

export interface PresetWarning {
  /** Stable code, e.g. `preset/basis-mismatch`. */
  code: 'preset/basis-mismatch' | 'preset/redundant-override' | 'preset/missing-locale';
  /** JSON pointer into the registry source. */
  path: string;
  message: string;
}

/** What a validated registry reports about its presets. */
export interface PresetReport {
  applied: AppliedPreset[];
  overrides: OverrideRecord[];
  warnings: PresetWarning[];
}
