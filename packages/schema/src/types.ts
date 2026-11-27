/**
 * The registry contract: the shape of a parsed `privacy.registry.yaml`.
 * Every other package builds on these types. Change them deliberately.
 */

export type LawfulBasis =
  | 'consent'
  | 'contract'
  | 'legal_obligation'
  | 'legitimate_interest'
  | 'vital_interests'
  | 'public_task';

/** BCP 47 language tag, e.g. "en", "de". */
export type Locale = string;

/** One string per locale declared in `Registry.locales`. */
export type LocalizedText = Record<Locale, string>;

/**
 * Retention forms: "session", "until-withdrawn", a duration ("30d"),
 * or relative to a project-emitted event ("30d-after-closed").
 */
export type Retention = string;

export interface Controller {
  name: string;
  contact: string;
  address?: string;
}

export interface Purpose {
  id: string;
  /** Bumped on every material change to this purpose. Starts at 1. */
  version: number;
  basis: LawfulBasis;
  title: LocalizedText;
  description: LocalizedText;
  /** Kinds of personal data processed, e.g. "email", "ip_address", "usage_events". */
  dataCategories: string[];
  retention: Retention;
  /** Only meaningful for `basis: consent`, where it must be "denied" (or omitted). */
  default?: 'denied' | 'granted';
}

export type TransferMechanism = 'adequacy' | 'scc' | 'dpf' | 'bcr';

export interface Processor {
  id: string;
  name: string;
  legalEntity?: string;
  /** ISO 3166-1 alpha-2 country code. */
  country: string;
  /** True when the controller itself runs this (no third party involved). */
  firstParty?: boolean;
  /** Required when `country` is outside the EU/EEA. */
  transferMechanism?: TransferMechanism;
  dpaUrl?: string;
  privacyUrl?: string;
  /** Where to send a data-subject request for data this processor holds. */
  subjectRequestProcess?: string;
}

interface ArtefactBase {
  id: string;
  /** Purpose ids. At least one. */
  purposes: string[];
  /** Processor id. Required for anything third-party. */
  processor?: string;
  description?: LocalizedText;
}

export interface ScriptArtefact extends ArtefactBase {
  kind: 'script';
  /** Absolute URL for third-party scripts, or a site-relative path. */
  src: string;
}

export interface CookieArtefact extends ArtefactBase {
  kind: 'cookie';
  /** Exactly one of `name` or `pattern` (a RegExp source, e.g. "^_ga_"). */
  name?: string;
  pattern?: string;
  /** "session" or a duration such as "365d". */
  duration: string;
  domain?: string;
  sameSite?: 'Strict' | 'Lax' | 'None';
  secure?: boolean;
  httpOnly?: boolean;
}

export interface StorageArtefact extends ArtefactBase {
  kind: 'storage';
  area: 'local' | 'session' | 'indexeddb';
  /** Exactly one of `key` or `pattern` (a RegExp source). For indexeddb: the database name. */
  key?: string;
  pattern?: string;
}

export interface IframeArtefact extends ArtefactBase {
  kind: 'iframe';
  /** Origin or URL prefix the embed loads from. */
  src: string;
}

export interface PixelArtefact extends ArtefactBase {
  kind: 'pixel';
  url: string;
}

export interface EndpointArtefact extends ArtefactBase {
  kind: 'endpoint';
  /** Origin or URL prefix that first-party code sends data to. */
  url: string;
}

export type Artefact =
  | ScriptArtefact
  | CookieArtefact
  | StorageArtefact
  | IframeArtefact
  | PixelArtefact
  | EndpointArtefact;

export type ArtefactKind = Artefact['kind'];

export interface CollectionField {
  name: string;
  /** Purpose id this field is collected for. */
  purpose: string;
  required?: boolean;
  /** Shown at the field. Generated from the purpose when omitted. */
  notice?: LocalizedText;
}

export interface CollectionPoint {
  id: string;
  description?: string;
  fields: CollectionField[];
}

export interface Registry {
  /** Registry file format version. */
  version: 1;
  controller: Controller;
  locales: Locale[];
  defaultLocale: Locale;
  purposes: Purpose[];
  processors: Processor[];
  artefacts: Artefact[];
  collectionPoints: CollectionPoint[];
}

/**
 * One adopted provider preset (an entry of the top-level `presets` list).
 * A preset declares one third-party tool: its processor and all its artefacts.
 * `resolvePresets` expands every entry into ordinary processors and artefacts.
 */
export interface PresetUse {
  /** Preset id in the catalogue, e.g. "plausible". */
  use: string;
  /** A major version (`1`: the newest 1.x.y in the catalogue) or an exact one ("1.0.2"). */
  version: number | string;
  /** Shorthand for presets with exactly one purpose slot: the project purpose id to bind it to. */
  purpose?: string;
  /** Preset purpose slot to project purpose id. Required when the preset has several slots. */
  purposes?: Record<string, string>;
  /** Values for the preset's parameters, e.g. `{ domain: example.org }`. */
  with?: Record<string, string | number | boolean>;
  /** Renames: the preset's default processor or artefact id to the id this project uses. */
  ids?: Record<string, string>;
  /** Default ids of preset artefacts this project does not use. Recorded as an override. */
  exclude?: string[];
  /**
   * Local deviations from the documented defaults, by default id. Any field
   * except `id` and `kind`; `null` removes an optional field. Always recorded.
   */
  overrides?: {
    processor?: Record<string, unknown>;
    artefacts?: Record<string, Record<string, unknown>>;
  };
}

/**
 * What `privacy.registry.yaml` may contain: a registry plus adopted presets.
 * Only the validator sees this shape; everything downstream receives the
 * expanded, plain `Registry`.
 */
export interface RegistrySource extends Registry {
  presets?: PresetUse[];
}

/**
 * One declared thing the runtime guard may let through, compiled from a Registry.
 *
 * Consent follows CookieConsent's model (categories, and services inside them).
 * The entry is consented when
 *  1. every id in `categories` is an accepted category, and
 *  2. if `service` is set, that service is accepted in EVERY one of `categories`
 *     (CookieConsent's `acceptedService(service, category)` for each of them).
 * An empty `categories` list means always allowed; `service` is then never set.
 */
export interface GuardEntry {
  /** Artefact id, for error messages and reports. */
  id: string;
  /** Exactly one of `name` (exact match) or `pattern` (RegExp source). */
  name?: string;
  pattern?: string;
  /** Consent-category ids (consent-purpose ids) that must ALL be accepted. */
  categories: string[];
  /**
   * Service id that must also be accepted within each of `categories`: the
   * artefact's processor id, which is the service key in the generated
   * CookieConsent config. Absent means category acceptance is enough (the
   * artefact has no processor, or it needs no consent at all).
   */
  service?: string;
}

/**
 * URL lists (`scripts`, `iframes`, `endpoints`) share one matching contract:
 *  - `name` is an origin ("https://plausible.io"), an absolute URL prefix
 *    ("https://cdn.example/widgets/"), or a site-relative path prefix starting
 *    with a single "/" (same origin as the page). A URL matches when its origin
 *    is equal and its pathname starts with the prefix's path; the longest
 *    matching prefix wins.
 *  - `pattern` is tested against the URL's origin + pathname (no query, no hash).
 * A same-origin script or iframe that no entry matches is first-party code and
 * is allowed without a declaration; a same-origin entry that does match applies
 * its consent requirement like any other.
 * The other lists match `name` exactly, or `pattern` against the whole key.
 */
export interface GuardManifest {
  cookies: GuardEntry[];
  localStorage: GuardEntry[];
  sessionStorage: GuardEntry[];
  indexedDB: GuardEntry[];
  scripts: GuardEntry[];
  iframes: GuardEntry[];
  /**
   * Where the page may send data with fetch / XMLHttpRequest / sendBeacon
   * (endpoint and pixel artefacts). The guard only uses this to label observed
   * requests as declared or undeclared; it never blocks them.
   */
  endpoints: GuardEntry[];
}
