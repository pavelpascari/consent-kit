/**
 * The subject request manifest: what `consent-kit build` writes to
 * `subject-requests.manifest.gen.json` when the registry has `subjectRequests`. It carries
 * the endpoint, the request types, the mailbox, the retention, the policy hash of the build, and
 * per locale the pages, the email texts and the fulfilment checklists.
 *
 * Declared again here (@consent-kit/documents has its own copy) so that this package depends
 * on nothing that runs at build time.
 */
import { isRecord } from '../manifest.ts';

export type SubjectRequestType = 'access' | 'erasure';
export const SUBJECT_REQUEST_TYPES: readonly SubjectRequestType[] = ['access', 'erasure'];

export interface SubjectRequestPages {
  form: string;
  received: string;
  /** With `{token}`, which the handler fills in. */
  confirm: string;
  confirmed: string;
  linkInvalid: string;
}

/** Email texts with `{placeholders}` the handler fills in. */
export interface SubjectRequestTexts {
  typeLabels: Record<SubjectRequestType, string>;
  notification: { subject: string; body: string };
  cookiePresent: string;
  cookieAbsent: string;
  confirmedPending: string;
  confirmedNotAsked: string;
  noDetails: string;
  confirmation: { subject: string; body: string };
  reminder: { subject: string; body: string; item: string; overdue: string; notNotified: string };
}

export interface SubjectRequestLocale {
  texts: SubjectRequestTexts;
  checklists: Partial<Record<SubjectRequestType, string>>;
  pages: SubjectRequestPages;
}

export interface SubjectRequestManifest {
  readonly manifestVersion: 1;
  readonly endpoint: string;
  readonly notify: string;
  readonly types: readonly SubjectRequestType[];
  /** "<n>d" or "<n>y". */
  readonly retention: string;
  readonly requesterEmail: { readonly processor: string } | null;
  readonly controller: { readonly name: string };
  readonly policyHash: string;
  readonly defaultLocale: string;
  readonly locales: Readonly<Record<string, SubjectRequestLocale>>;
  readonly unreviewedPhrases: readonly string[];
}

const HEX_64 = /^[0-9a-f]{64}$/;
const RETENTION = /^[1-9][0-9]*[dy]$/;
const KEYS = ['controller', 'defaultLocale', 'endpoint', 'locales', 'manifestVersion', 'notify', 'policyHash', 'requesterEmail', 'retention', 'types', 'unreviewedPhrases'];

/**
 * Checks a manifest (typically an imported `subject-requests.manifest.gen.json`) and returns
 * it typed. Throws on anything malformed: a handler must not start on texts or pages it
 * cannot trust to be complete.
 */
export function parseSubjectRequestManifest(value: unknown): SubjectRequestManifest {
  const fail = (problem: string): never => {
    throw new Error(`consent-kit: invalid subject request manifest: ${problem}`);
  };
  if (!isRecord(value)) return fail('not an object');
  const keys = Object.keys(value).sort();
  if (keys.length !== KEYS.length || keys.some((key, index) => key !== KEYS[index])) return fail(`expected exactly the keys ${KEYS.join(', ')}`);
  if (value.manifestVersion !== 1) return fail('manifestVersion must be 1');
  if (typeof value.endpoint !== 'string' || !value.endpoint.startsWith('/') || value.endpoint.startsWith('//')) return fail('endpoint must be a site-relative path');
  if (typeof value.notify !== 'string' || !value.notify.includes('@')) return fail('notify must be an email address');
  const types = value.types;
  if (!Array.isArray(types) || types.length === 0 || !types.every((type): type is SubjectRequestType => (SUBJECT_REQUEST_TYPES as readonly unknown[]).includes(type))) {
    return fail(`types must be a non-empty list of ${SUBJECT_REQUEST_TYPES.join(', ')}`);
  }
  if (typeof value.retention !== 'string' || !RETENTION.test(value.retention)) return fail('retention must be "<n>d" or "<n>y"');
  const requesterEmail = value.requesterEmail;
  if (requesterEmail !== null && !(isRecord(requesterEmail) && typeof requesterEmail.processor === 'string')) return fail('requesterEmail must be null or { processor }');
  if (!isRecord(value.controller) || typeof value.controller.name !== 'string') return fail('controller must be { name }');
  if (typeof value.policyHash !== 'string' || !HEX_64.test(value.policyHash)) return fail('policyHash must be 64 lowercase hex digits');
  if (!isRecord(value.locales) || Object.keys(value.locales).length === 0) return fail('locales must be a non-empty object');
  if (typeof value.defaultLocale !== 'string' || !Object.hasOwn(value.locales, value.defaultLocale)) return fail('defaultLocale must be one of the locales');
  const locales: Record<string, SubjectRequestLocale> = {};
  for (const [locale, entry] of Object.entries(value.locales)) {
    const at = `locales.${locale}`;
    if (!isRecord(entry) || !isRecord(entry.texts) || !isRecord(entry.checklists) || !isRecord(entry.pages)) return fail(`${at} must have texts, checklists and pages`);
    const strings = (holder: unknown, names: readonly string[], where: string) => {
      if (!isRecord(holder)) return fail(`${where} must be an object`);
      for (const name of names) if (typeof holder[name] !== 'string') fail(`${where}.${name} must be a string`);
    };
    const texts = entry.texts;
    strings(texts, ['cookiePresent', 'cookieAbsent', 'confirmedPending', 'confirmedNotAsked', 'noDetails'], `${at}.texts`);
    strings(texts.typeLabels, SUBJECT_REQUEST_TYPES, `${at}.texts.typeLabels`);
    strings(texts.notification, ['subject', 'body'], `${at}.texts.notification`);
    strings(texts.confirmation, ['subject', 'body'], `${at}.texts.confirmation`);
    strings(texts.reminder, ['subject', 'body', 'item', 'overdue', 'notNotified'], `${at}.texts.reminder`);
    strings(entry.pages, ['form', 'received', 'confirm', 'confirmed', 'linkInvalid'], `${at}.pages`);
    if (!(entry.pages.confirm as string).includes('{token}')) fail(`${at}.pages.confirm must hold the {token} placeholder`);
    strings(entry.checklists, types, `${at}.checklists`);
    locales[locale] = entry as unknown as SubjectRequestLocale;
  }
  const unreviewed = value.unreviewedPhrases;
  if (!Array.isArray(unreviewed) || !unreviewed.every((id) => typeof id === 'string')) return fail('unreviewedPhrases must be a list of phrase ids');
  return {
    manifestVersion: 1,
    endpoint: value.endpoint,
    notify: value.notify,
    types: [...types],
    retention: value.retention,
    requesterEmail: requesterEmail === null ? null : { processor: (requesterEmail as { processor: string }).processor },
    controller: { name: value.controller.name },
    policyHash: value.policyHash,
    defaultLocale: value.defaultLocale,
    locales,
    unreviewedPhrases: [...(unreviewed as string[])],
  };
}
