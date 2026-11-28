import type { Artefact, CookieArtefact, Processor, Purpose, Registry, StorageArtefact } from '@consent-kit/schema';
import type { Category, CookieConsentConfig, CookieItem, CookieTable, Section, Service, Translation } from 'vanilla-cookieconsent';
import { compareStrings, consentCategoriesOf, consentPurposeIds, consentServiceOf, escapeHtml, localize } from './internal.ts';
import { RECEIPTS_RUNTIME_MODULE, type ReceiptSettings } from './receipts.ts';
import { uiStringsFor, type UiStrings } from './strings.ts';

/** Id of the generated read-only category. A consent purpose may not use this id. */
export const NECESSARY_CATEGORY = 'necessary';

/** CookieConsent's own consent cookie (its default `cookie.name`) and default lifetime. */
export const CONSENT_COOKIE_NAME = 'cc_cookie';
const CONSENT_COOKIE_DAYS = 182;

export interface CookieConsentOptions {
  /**
   * CookieConsent's single, global revision number. Bump it whenever any
   * consent purpose's version bumps; everyone is then asked again.
   */
  revision: number;
}

/** The generated config: a `CookieConsentConfig` whose translations are always inline objects. */
export interface GeneratedCookieConsentConfig extends CookieConsentConfig {
  revision: number;
  language: { default: string; translations: Record<string, Translation> };
}

type TableArtefact = CookieArtefact | StorageArtefact;

/**
 * Compile the registry into a CookieConsent v3 config.
 *
 * - One category per consent purpose (off by default), plus one read-only,
 *   enabled `necessary` category. Non-consent purposes never get a toggle.
 * - Inside each category, one service per processor with an artefact there, keyed
 *   by processor id, each with its own toggle (artefacts of every kind count,
 *   not only cookies). `guardManifest` and `consentScriptTag` use the same key.
 * - An artefact bound to several consent purposes appears under EACH of them
 *   (service, autoClear, cookie table); `guardManifest` requires all of them,
 *   and the artefact's service in all of them.
 *   An artefact with at least one consent purpose is never listed as necessary.
 * - `autoClear` and service `cookies` hold cookie artefacts only: CookieConsent
 *   cannot erase localStorage/sessionStorage/IndexedDB. Storage artefacts are
 *   listed in the cookie tables for information, with their declared `duration`
 *   when they have one.
 */
export function cookieConsentConfig(registry: Registry, options: CookieConsentOptions): GeneratedCookieConsentConfig {
  const { revision } = options;
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`consent-kit: revision must be a non-negative integer, got ${String(revision)}`);
  }

  const consentIds = consentPurposeIds(registry);
  if (consentIds.has(NECESSARY_CATEGORY)) {
    throw new Error(
      `consent-kit: a consent purpose cannot use the id "${NECESSARY_CATEGORY}"; it is reserved for the read-only category`,
    );
  }
  const consentPurposes = registry.purposes.filter((p) => consentIds.has(p.id));
  const processors = new Map(registry.processors.map((p) => [p.id, p]));

  const artefactsByCategory = new Map<string, Artefact[]>(consentPurposes.map((p) => [p.id, []]));
  const necessaryArtefacts: Artefact[] = [];
  for (const artefact of registry.artefacts) {
    const categories = consentCategoriesOf(artefact, consentIds);
    if (categories.length === 0) necessaryArtefacts.push(artefact);
    for (const category of categories) artefactsByCategory.get(category)?.push(artefact);
  }

  const categories: Record<string, Category> = {
    [NECESSARY_CATEGORY]: { enabled: true, readOnly: true },
  };
  for (const purpose of consentPurposes) {
    categories[purpose.id] = category(purpose.id, artefactsByCategory.get(purpose.id) ?? [], processors);
  }

  const translations: Record<string, Translation> = {};
  for (const locale of registry.locales) {
    translations[locale] = translation(registry, locale, consentPurposes, artefactsByCategory, necessaryArtefacts, processors);
  }

  return {
    mode: 'opt-in',
    revision,
    respectGpc: true,
    autoClearCookies: true,
    manageScriptTags: true,
    guiOptions: {
      consentModal: { layout: 'box', equalWeightButtons: true, flipButtons: false },
      preferencesModal: { layout: 'box', equalWeightButtons: true, flipButtons: false },
    },
    categories,
    language: { default: registry.defaultLocale, translations },
  };
}

function cookieItem(cookie: CookieArtefact): CookieItem {
  const item: CookieItem = {
    name: cookie.pattern !== undefined ? new RegExp(cookie.pattern) : (cookie.name ?? ''),
  };
  if (cookie.domain !== undefined) item.domain = cookie.domain;
  return item;
}

function isCookie(artefact: Artefact): artefact is CookieArtefact {
  return artefact.kind === 'cookie';
}

function category(categoryId: string, artefacts: Artefact[], processors: Map<string, Processor>): Category {
  const out: Category = { enabled: false, readOnly: false };

  // Every artefact here has this category, so its service key is its processor id (see consentServiceOf).
  const serviceOf = (a: Artefact) => consentServiceOf(a, [categoryId]);
  const processorIds = [...new Set(artefacts.flatMap((a) => serviceOf(a) ?? []))].sort(compareStrings);
  if (processorIds.length > 0) {
    const services: Record<string, Service> = {};
    for (const id of processorIds) {
      const service: Service = { label: escapeHtml(processors.get(id)?.name ?? id) };
      const cookies = artefacts.filter((a) => serviceOf(a) === id).filter(isCookie).map(cookieItem);
      if (cookies.length > 0) service.cookies = cookies;
      services[id] = service;
    }
    out.services = services;
  }

  const cookies = artefacts.filter(isCookie).map(cookieItem);
  if (cookies.length > 0) out.autoClear = { cookies };
  return out;
}

function translation(
  registry: Registry,
  locale: string,
  consentPurposes: Purpose[],
  artefactsByCategory: Map<string, Artefact[]>,
  necessaryArtefacts: Artefact[],
  processors: Map<string, Processor>,
): Translation {
  const strings = uiStringsFor(locale);
  const purposes = new Map(registry.purposes.map((p) => [p.id, p]));
  const text = (purpose: Purpose, field: 'title' | 'description') =>
    localize(purpose[field], locale, registry.defaultLocale) ?? purpose.id;

  const row = (artefact: TableArtefact): Record<string, string> => ({
    name: escapeHtml(displayName(artefact)),
    provider: escapeHtml(
      (artefact.processor !== undefined ? processors.get(artefact.processor)?.name : undefined) ?? registry.controller.name,
    ),
    duration: escapeHtml(displayDuration(artefact, strings)),
    purpose:
      localize(artefact.description, locale, registry.defaultLocale) ??
      artefact.purposes.map((id) => { const p = purposes.get(id); return p ? text(p, 'title') : id; }).join(', '),
  });
  const table = (rows: Record<string, string>[]): CookieTable | undefined =>
    rows.length > 0 ? { headers: { ...strings.table }, body: rows } : undefined;
  const tableArtefacts = (artefacts: Artefact[]): TableArtefact[] =>
    artefacts.filter((a): a is TableArtefact => a.kind === 'cookie' || a.kind === 'storage');

  const necessaryRows = tableArtefacts(necessaryArtefacts).map(row);
  const declaresConsentCookie = registry.artefacts.some((a) => a.kind === 'cookie' && a.name === CONSENT_COOKIE_NAME);
  if (!declaresConsentCookie) {
    necessaryRows.push({
      name: CONSENT_COOKIE_NAME,
      provider: escapeHtml(registry.controller.name),
      duration: `${CONSENT_COOKIE_DAYS} ${strings.duration.days}`,
      purpose: strings.consentCookiePurpose,
    });
  }

  const sections: Section[] = [
    section(strings.necessary.title, strings.necessary.description, NECESSARY_CATEGORY, table(necessaryRows)),
    ...consentPurposes.map((purpose) =>
      section(
        text(purpose, 'title'),
        text(purpose, 'description'),
        purpose.id,
        table(tableArtefacts(artefactsByCategory.get(purpose.id) ?? []).map(row)),
      ),
    ),
  ];

  return {
    consentModal: { ...strings.consentModal },
    preferencesModal: { ...strings.preferencesModal, sections },
  };
}

function section(title: string, description: string, linkedCategory: string, cookieTable: CookieTable | undefined): Section {
  const out: Section = { title, description, linkedCategory };
  if (cookieTable) out.cookieTable = cookieTable;
  return out;
}

const STORAGE_AREA_LABEL = { local: 'localStorage', session: 'sessionStorage', indexeddb: 'IndexedDB' } as const;

function displayName(artefact: TableArtefact): string {
  if (artefact.kind === 'cookie') return artefact.name ?? artefact.pattern ?? artefact.id;
  return `${artefact.key ?? artefact.pattern ?? artefact.id} (${STORAGE_AREA_LABEL[artefact.area]})`;
}

function displayDuration(artefact: TableArtefact, strings: UiStrings): string {
  if (artefact.kind === 'storage' && (artefact.duration === undefined || artefact.duration === 'persistent')) {
    // Undeclared: what the browser does. Session storage ends with the tab, the other areas never expire.
    return artefact.duration === undefined && artefact.area === 'session' ? strings.duration.session : strings.duration.persistent;
  }
  if (artefact.duration === 'session') return strings.duration.session;
  const days = /^(\d+)d$/.exec(artefact.duration ?? '');
  if (days) return `${days[1]} ${days[1] === '1' ? strings.duration.day : strings.duration.days}`;
  return artefact.duration ?? '';
}

export interface RenderModuleOptions {
  /** Emit TypeScript (type import + annotation). Set to false for a plain ES module. Default true. */
  typescript?: boolean;
  /**
   * Consent receipts (`receiptSettings`). When given, the module imports
   * `installConsentReceipts` from @consent-kit/storage and calls it on import, so every
   * decision CookieConsent reports is POSTed to the endpoint, whatever callbacks the
   * site passes to `CookieConsent.run`. The settings are exported as `consentReceipts`.
   */
  receipts?: ReceiptSettings;
}

/**
 * Source of an ES/TypeScript module exporting the config. Unlike JSON, this keeps
 * RegExp values (autoClear patterns) as RegExp literals. Throws on values that
 * cannot be written as a literal (functions, class instances).
 */
export function renderCookieConsentModule(config: CookieConsentConfig, options: RenderModuleOptions = {}): string {
  const typescript = options.typescript ?? true;
  const { receipts } = options;
  const lines = ['// Generated by consent-kit from privacy.registry.yaml. Do not edit.'];
  if (typescript) lines.push("import type { CookieConsentConfig } from 'vanilla-cookieconsent';");
  if (receipts !== undefined) {
    lines.push(
      `import { installConsentReceipts } from '${RECEIPTS_RUNTIME_MODULE}';`,
      '',
      '/**',
      ' * Consent receipts (registry "receipts"): one JSON POST to `endpoint` per decision, on',
      " * CookieConsent's first-consent and change events. Installed when this module is imported.",
      ' */',
      `export const consentReceipts = ${literal(receipts, '', 'receipts')};`,
      '',
      'installConsentReceipts(consentReceipts);',
    );
  }
  lines.push(
    '',
    `export const cookieConsentConfig${typescript ? ': CookieConsentConfig' : ''} = ${literal(config, '', 'config')};`,
    '',
    'export default cookieConsentConfig;',
    '',
  );
  return lines.join('\n');
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function stringLiteral(value: string): string {
  return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function literal(value: unknown, indent: string, path: string): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return stringLiteral(value);
    case 'boolean':
      return String(value);
    case 'number':
      if (!Number.isFinite(value)) break;
      return String(value);
    case 'object': {
      const inner = `${indent}  `;
      if (value instanceof RegExp) return String(value);
      if (Array.isArray(value)) {
        if (value.length === 0) return '[]';
        return `[\n${value.map((v, i) => `${inner}${literal(v, inner, `${path}[${i}]`)},\n`).join('')}${indent}]`;
      }
      const proto = Object.getPrototypeOf(value) as unknown;
      if (proto !== Object.prototype && proto !== null) break;
      const entries = Object.entries(value).filter(([, v]) => v !== undefined);
      if (entries.length === 0) return '{}';
      return `{\n${entries
        .map(([k, v]) => `${inner}${IDENTIFIER.test(k) ? k : stringLiteral(k)}: ${literal(v, inner, `${path}.${k}`)},\n`)
        .join('')}${indent}}`;
    }
  }
  throw new Error(`consent-kit: cannot render ${path} (${typeof value}) as a module literal`);
}
