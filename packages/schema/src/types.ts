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

/** The data protection officer (Art. 37 GDPR), as printed in the privacy policy (Art. 13(1)(b)). */
export interface DataProtectionOfficer {
  name?: string;
  /** Email address, URL or postal address the officer can be reached at. */
  contact: string;
}

/** The supervisory authority complaints go to (Art. 13(2)(d), Art. 77 GDPR). */
export interface SupervisoryAuthority {
  name: string;
  url?: string;
  address?: string;
}

/** The representative in the Union of a controller that is not established there (Art. 27 GDPR). */
export interface EuRepresentative {
  name: string;
  contact: string;
  address?: string;
}

export interface Controller {
  name: string;
  contact: string;
  address?: string;
  /**
   * The designated data protection officer, or `false`: none is designated.
   * The validator requires one of the two; silence is not a statement.
   * (Optional in this type only because a registry released before the field
   * existed is still read from the lock file.)
   */
  dpo?: DataProtectionOfficer | false;
  /** Required by the validator. */
  supervisoryAuthority?: SupervisoryAuthority;
  /** Only for controllers not established in the Union. Absent means: not needed. */
  euRepresentative?: EuRepresentative;
}

/**
 * Automated decision-making, including profiling, within the meaning of Art. 22 GDPR:
 * `false` states that none takes place; otherwise the information Art. 13(2)(f) asks for.
 */
export type AutomatedDecisionMaking =
  | false
  | {
      /** Meaningful information about the logic involved. */
      logic: LocalizedText;
      /** The significance and the envisaged consequences for the data subject. */
      consequences: LocalizedText;
    };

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
  /** The interest pursued (Art. 13(1)(d)). Required when `basis` is `legitimate_interest`, and only allowed there. */
  legitimateInterest?: LocalizedText;
  /** Required by the validator on every purpose: `false`, or what the automated decision does. */
  automatedDecisionMaking?: AutomatedDecisionMaking;
  /**
   * Categories of data subjects (Art. 30(1)(c)), as ids, e.g. "visitors". At least one;
   * required by the validator. Named in `Registry.dataSubjectCategories`.
   */
  dataSubjects?: string[];
  /**
   * Processor ids: recipients of this purpose's data that no artefact shows, e.g. the
   * email provider behind a form. `[]` states that there are none besides the
   * processors of the purpose's artefacts. Absent means: not stated.
   */
  processors?: string[];
}

export type TransferMechanism = 'adequacy' | 'scc' | 'dpf' | 'bcr';

/**
 * How a recipient relates to the controller: a processor acting on instructions
 * (Art. 28), a controller in its own right, or a joint controller (Art. 26).
 */
export type ProcessorRole = 'processor' | 'independent_controller' | 'joint_controller';

export interface Processor {
  id: string;
  name: string;
  /** Default: "processor". */
  role?: ProcessorRole;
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
  /**
   * How long the entry is kept: "<n>d", or "persistent" (until deleted). A declaration for
   * the documents; the project's own code has to honour it. Absent: the browser's default
   * for the area (session storage ends with the tab, the others never expire).
   */
  duration?: string;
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

/**
 * A resource the page loads without running it: a stylesheet, a font, or an audio or video
 * file. Declared so that the Content-Security-Policy can admit its origin and the documents
 * can name its provider (who learns the visitor's IP address when the file is fetched).
 *
 * Nothing consent-kit generates can hold such a load back until consent: CookieConsent
 * only manages `<script>` tags, the guard does not intercept `<link>`, CSS `url()` or
 * `<video>`, and the CSP is the same before and after a decision. A third-party resource
 * may therefore only be bound to purposes whose basis is not consent; the validator
 * rejects anything else. Site-relative resources need no declaration at all.
 */
interface ResourceArtefactBase extends ArtefactBase {
  /** Absolute URL of the file, or an origin or URL prefix that covers several files. */
  src: string;
}

export interface StylesheetArtefact extends ResourceArtefactBase {
  kind: 'stylesheet';
}

export interface FontArtefact extends ResourceArtefactBase {
  kind: 'font';
}

export interface MediaArtefact extends ResourceArtefactBase {
  kind: 'media';
}

export type Artefact =
  | ScriptArtefact
  | CookieArtefact
  | StorageArtefact
  | IframeArtefact
  | PixelArtefact
  | EndpointArtefact
  | StylesheetArtefact
  | FontArtefact
  | MediaArtefact;

export type ArtefactKind = Artefact['kind'];

/** Whether the data subject has to provide the data (Art. 13(2)(e) GDPR). */
export type Provision = 'statutory' | 'contractual' | 'voluntary';

export interface CollectionField {
  name: string;
  /** Purpose id this field is collected for. */
  purpose: string;
  required?: boolean;
  /** Shown at the field. Generated from the purpose when omitted. */
  notice?: LocalizedText;
  /**
   * Required by the validator. `statutory`: the law requires the data. `contractual`: a
   * contract requires it, or it is needed to enter into one. `voluntary`: neither.
   */
  provision?: Provision;
  /** What happens if the data is not provided. Required unless `provision` is `voluntary`. */
  consequence?: LocalizedText;
}

export interface CollectionPoint {
  id: string;
  /** The form's name in the documents. */
  title?: LocalizedText;
  /** Internal note; never printed in a document. */
  description?: string;
  fields: CollectionField[];
}

/** One kind of personal data, as named in the documents. */
export interface DataCategory {
  title: LocalizedText;
  /** True for a special category of personal data (Art. 9 GDPR). */
  special?: boolean;
}

/** One category of data subjects, as named in the record of processing activities. */
export interface DataSubjectCategory {
  title: LocalizedText;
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
  /**
   * Data category id to its name. Optional; once present, every id in a purpose's
   * `dataCategories` must be declared here.
   */
  dataCategories?: Record<string, DataCategory>;
  /** Data subject category id to its name. Same rule as `dataCategories`, for `purposes[].dataSubjects`. */
  dataSubjectCategories?: Record<string, DataSubjectCategory>;
  /**
   * Retention event id (the `<event>` of "30d-after-<event>") to what happens, worded to
   * follow "after": `closed: { en: "the report is closed" }`. Same rule as `dataCategories`.
   */
  retentionEvents?: Record<string, LocalizedText>;
  /** General description of the technical and organisational security measures (Art. 30(1)(g)). */
  securityMeasures?: LocalizedText;
  /**
   * Deviations from the strict Content-Security-Policy that `consent-kit build` generates.
   * Absent means: the strict policy, enforced.
   */
  csp?: CspConfig;
  /**
   * Where proof of each consent decision goes. Required by the validator as soon as one
   * purpose is based on consent: either an endpoint, or an explicit opt-out with a reason.
   * (Optional in this type only because a registry released before the field existed is
   * still read from the lock file, and a registry without consent purposes needs none.)
   */
  receipts?: Receipts;
  /**
   * Receiving data subject requests (access, Art. 15, and erasure, Art. 17 GDPR) through a form
   * on the site's own domain. consent-kit receives, records, notifies and reminds; a person
   * gathers or deletes the data and answers. Absent means: the site has no such form, and the
   * privacy policy only names the controller's contact.
   *
   * Enabling it adds the built-in purpose `subject-requests` (`subjectRequestPurpose`), which
   * the documents list like any other.
   */
  subjectRequests?: SubjectRequests;
  /**
   * The provider identification (German "Impressum") under § 5 DDG and § 18 (2) MStV. Its
   * presence means: generate `imprint.<locale>.md`. Name, postal address and email come from
   * `controller` (whose `address` the validator then requires); this block holds the rest.
   */
  imprint?: Imprint;
}

/** The register a provider is entered in (§ 5 (1) no. 4 DDG). */
export type RegisterType = 'commercial' | 'association' | 'partnership' | 'cooperative';

export interface RegisterEntry {
  /** Handelsregister, Vereinsregister, Partnerschaftsregister or Genossenschaftsregister. */
  type: RegisterType;
  /** The register court, e.g. "Amtsgericht Charlottenburg". */
  court: string;
  /** The registration number, e.g. "HRB 123456 B". */
  number: string;
}

/** A person named with their postal address. */
export interface NamedAddress {
  name: string;
  address: string;
}

/**
 * What an imprint needs beyond the controller's name, address and email. Every field is
 * optional: which ones apply depends on the provider (a sole trader has no register entry and
 * no representative; a company has both).
 */
export interface Imprint {
  /** Legal form, e.g. "GmbH" or "UG (haftungsbeschränkt)". Leave it out for a sole trader. */
  legalForm?: string;
  /** The persons authorised to represent a legal entity, e.g. its managing directors. */
  representedBy?: string[];
  /**
   * A telephone number: the second channel for fast, direct contact next to the email address
   * (§ 5 (1) no. 2 DDG).
   */
  phone?: string;
  /** Or a contact form as that second channel: an http(s) URL or a site-relative path. */
  contactForm?: string;
  register?: RegisterEntry;
  /** VAT identification number under § 27a UStG, e.g. "DE123456789". */
  vatId?: string;
  /** Business identification number (Wirtschafts-Identifikationsnummer) under § 139c AO. */
  businessId?: string;
  /**
   * The person responsible for journalistic-editorial content under § 18 (2) MStV, with their
   * address. Only for sites with such content (a blog, a magazine, news).
   */
  editorialResponsible?: NamedAddress;
}

/** The kinds of data subject request the generated form and the handler accept. */
export type SubjectRequestType = 'access' | 'erasure';

export interface SubjectRequests {
  /**
   * Site-relative path the form posts to and the handler answers, e.g. "/privacy/requests".
   * Never another origin: the browser has to send the consent cookie with the request, so that
   * the request can be tied to that browser's consent receipts.
   */
  endpoint: string;
  /** The mailbox every request is emailed to, e.g. "privacy@example.com". */
  notify: string;
  /** Which requests the form offers. At least one; v1 knows `access` and `erasure`. */
  types: SubjectRequestType[];
  /**
   * How long a request record is kept after the request is closed: "<n>d" or "<n>y". Required,
   * with no default: the controller decides it (it is the proof that a request was answered).
   */
  retention: string;
  /**
   * Email the requester a confirmation link, through this provider. Optional; the processor
   * must be declared under `processors`, since it receives the requester's address.
   */
  requesterEmail?: { processor: string };
}

/**
 * A consent receipt is the proof of one decision: CookieConsent's `consentId`, the accepted
 * and rejected consent purposes with their versions, the policy hash and revision of the
 * build, the event (`first` or `change`) and the time. The consent cookie is the working
 * copy in the browser; receipts are the record the site keeps.
 *
 * Exactly one of the two forms:
 *  - `{ endpoint }`: the generated CookieConsent module POSTs every receipt there. A
 *    site-relative path ("/consent-receipts") or an https URL; a third-party URL must be
 *    covered by a declared endpoint artefact whose purposes need no consent. The endpoint
 *    is the site's to provide, and must hash `consentId` before storing it.
 *  - `{ optOut: { reason } }`: no receipts are sent. Reported as a warning by
 *    `consent-kit check` and stated in the audit report, with the reason.
 */
export type Receipts = { endpoint: string } | { optOut: { reason: string } };

/** One loosening of one directive of the generated Content-Security-Policy. */
export interface CspAllowance {
  /** The directive to loosen, e.g. "style-src". */
  directive: string;
  /** Source expressions to add, exactly as they appear in the header: `'unsafe-inline'`, `data:`, `https://cdn.example`. */
  sources: string[];
  /** Why the site needs it. Printed wherever the deviation is listed. */
  reason: string;
}

/**
 * Everything that makes the generated Content-Security-Policy weaker than, or different
 * from, the strict default. It lives in the registry so that each loosening is validated,
 * part of the policy hash, and classified by the diff like any other declaration.
 */
export interface CspConfig {
  /** Additional sources per directive, each with a reason. */
  allow?: CspAllowance[];
  /**
   * Emit `Content-Security-Policy-Report-Only` instead of the enforcing header: violations
   * are reported but nothing is blocked. For rolling a policy out, not for staying on.
   */
  reportOnly?: boolean;
  /** `report-uri`: where browsers POST violation reports. A third-party URL must be a declared endpoint artefact. */
  reportUri?: string;
  /** `report-to`: name of a reporting group. With `reportUri`, a `Reporting-Endpoints` header for it is generated too. */
  reportTo?: string;
  /**
   * `false` leaves out `upgrade-insecure-requests`, for a site that is served over plain
   * http. (It is also left out, and reported, when the registry declares an http: URL.)
   */
  upgradeInsecureRequests?: boolean;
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
 *    is equal and its pathname is under the prefix's path by whole segments
 *    (`pathCovers`): equal to it, or continuing it with a "/", or starting with
 *    it when the prefix itself ends in "/". "/collect" therefore matches
 *    "/collect" and "/collect/x" but not "/collector"; a bare origin and the
 *    prefix "/" match every path. The longest matching prefix wins.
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
   * Every other declared network destination: where the page may send data with
   * fetch / XMLHttpRequest / sendBeacon (endpoint and pixel artefacts), and the
   * stylesheets, fonts and media files it loads. The guard only uses this to
   * label the requests it observes as declared or undeclared; it never blocks
   * them, and it does not see `<link>`, CSS `url()` or `<video>` loads at all.
   * Those are the Content-Security-Policy's to stop and the audit's to report.
   */
  endpoints: GuardEntry[];
}
