/**
 * Data subject requests (`subjectRequests`): the built-in purpose as the documents list it, the
 * fulfilment checklist, the request form and the pages the handler answers with, and the texts
 * of the emails @consent-kit/server sends. Everything is written with the phrase library, so a
 * lawyer reviews it like any other document text; until then it is a draft.
 *
 * `subjectRequestOutputs` puts it together for `consent-kit build`: the HTML files a site
 * embeds, and the manifest the handler is configured with (`subject-requests.manifest.gen.json`).
 */
import {
  SUBJECT_REQUEST_CLOSED_EVENT,
  SUBJECT_REQUEST_DATA_SUBJECT,
  SUBJECT_REQUESTS_PURPOSE_ID,
  SUBJECT_REQUEST_TYPES,
  subjectRequestPurpose,
} from '@consent-kit/schema';
import type { Artefact, LocalizedText, Purpose, Registry, SubjectRequestType } from '@consent-kit/schema';
import { createCollector, createDoc, resolveLocales, type CommonOptions, type Doc, type Shared } from './context.ts';
import { compareStrings, sortById } from './internal.ts';
import type { Phraser } from './phrases/phrases.ts';

/** The name of the form field that catches automated submissions. The handler stores nothing when it is filled in. */
export const HONEYPOT_FIELD = 'website';
/** The longest `details` the form and the handler accept, in characters. */
export const MAX_DETAILS_LENGTH = 2000;
/** The longest email address the form and the handler accept. */
export const MAX_EMAIL_FIELD_LENGTH = 254;
/** How long a confirmation link stays valid, in days. @consent-kit/server uses the same default. */
export const CONFIRMATION_DAYS = 7;

/** A text of one locale that is looked up only when it is read, so that only phrases a document prints count as used. */
function lazyText(locale: string, get: () => string): LocalizedText {
  const text: LocalizedText = {};
  Object.defineProperty(text, locale, { get, enumerable: true });
  return text;
}

/**
 * The registry as the documents of one locale see it: with the built-in purpose of
 * `subjectRequests`, and names for its data categories, data subjects and retention event
 * where the registry does not declare its own.
 */
export function withBuiltInPurposes(registry: Registry, locale: string, t: Phraser['t']): Registry {
  const builtIn = subjectRequestPurpose(registry);
  if (builtIn === undefined) return registry;
  const text = (get: () => string) => lazyText(locale, get);
  const purpose: Purpose = {
    ...builtIn,
    title: text(() => t('subject_request.purpose.title')),
    description: text(() => t('subject_request.purpose.description')),
  };
  return {
    ...registry,
    purposes: [...registry.purposes, purpose],
    dataCategories: {
      requester_email: { title: text(() => t('subject_request.category.requester_email')) },
      request_details: { title: text(() => t('subject_request.category.request_details')) },
      ...registry.dataCategories,
    },
    dataSubjectCategories: { [SUBJECT_REQUEST_DATA_SUBJECT]: { title: text(() => t('subject_request.subjects.requesters')) }, ...registry.dataSubjectCategories },
    retentionEvents: { [SUBJECT_REQUEST_CLOSED_EVENT]: text(() => t('subject_request.event.closed')), ...registry.retentionEvents },
  };
}

// ---------------------------------------------------------------------------------------------
// The fulfilment checklist
// ---------------------------------------------------------------------------------------------

function artefactName(artefact: Artefact): string {
  switch (artefact.kind) {
    case 'cookie':
      return artefact.name ?? artefact.pattern ?? artefact.id;
    case 'storage':
      return artefact.key ?? artefact.pattern ?? artefact.id;
    case 'pixel':
    case 'endpoint':
      return artefact.url;
    default:
      return artefact.src;
  }
}

function artefactKind(doc: Doc, artefact: Artefact): string {
  return artefact.kind === 'storage' ? doc.t(`kind.storage.${artefact.area}`) : doc.t(`kind.${artefact.kind}`);
}

/**
 * The fulfilment checklist of one request type in one locale, as plain text: for the person who
 * answers the request. It lists, from the registry, each purpose with its data, retention, where
 * the data lives and who receives it; each processor with the process it publishes for subject
 * requests; for erasure, what a legal obligation keeps; and the consent-receipts step.
 */
export function checklistText(doc: Doc, type: SubjectRequestType): string {
  const { t, registry } = doc;
  const lines: string[] = [t(`checklist.title.${type}`), t('checklist.disclaimer'), ''];
  let step = 0;
  const numbered = (text: string) => {
    step += 1;
    lines.push(`${step}. ${text}`);
  };

  numbered(t('checklist.identity'));

  numbered(t(`checklist.purposes.${type}`));
  for (const purpose of doc.purposes()) {
    const categories = [...purpose.dataCategories].sort(compareStrings).map((category) => doc.dataCategory(category, true));
    lines.push(t('checklist.purpose', { purpose: doc.purposeTitle(purpose.id), basis: t(`basis.${purpose.basis}`), categories: categories.join(', '), retention: doc.retention(purpose.retention) }));
    const places = [
      ...sortById(registry.artefacts.filter((artefact) => artefact.purposes.includes(purpose.id))).map((artefact) => t('checklist.artefact', { kind: artefactKind(doc, artefact), name: artefactName(artefact) })),
      ...sortById(registry.collectionPoints.filter((point) => point.fields.some((field) => field.purpose === purpose.id))).map((point) => t('checklist.form', { name: doc.text(point.title) ?? point.id })),
      ...(purpose.id === SUBJECT_REQUESTS_PURPOSE_ID ? [t('checklist.request_records')] : []),
    ];
    lines.push(places.length === 0 ? t('checklist.where_none') : t('checklist.where', { places: places.join('; ') }));
    const recipients = doc.recipientsOf(purpose.id);
    if (recipients.length > 0) lines.push(t('checklist.recipients', { processors: recipients.map((processor) => doc.processorName(processor)).join(', ') }));
  }

  numbered(t('checklist.processors'));
  const processors = sortById(registry.processors).filter((processor) => processor.firstParty !== true);
  if (processors.length === 0) lines.push(t('checklist.no_processors'));
  for (const processor of processors) {
    lines.push(t('checklist.processor', { processor: doc.processorName(processor), process: processor.subjectRequestProcess ?? t('checklist.processor_none') }));
  }

  if (type === 'erasure') {
    const kept = doc.purposes().filter((purpose) => purpose.basis === 'legal_obligation');
    if (kept.length > 0) {
      numbered(t('checklist.keep'));
      for (const purpose of kept) lines.push(t('checklist.keep_item', { purpose: doc.purposeTitle(purpose.id) }));
    }
  }

  const receipts = registry.receipts;
  if (receipts !== undefined && 'endpoint' in receipts) numbered(t(`checklist.receipts.${type}`));

  numbered(t('checklist.answer'));
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------
// The form and the pages
// ---------------------------------------------------------------------------------------------

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface FormOptions {
  /** Prefix of the element ids, for a page that shows more than one form. Default "ck-sr". */
  idPrefix?: string;
}

/**
 * The request form of one locale as an HTML fragment: a plain `<form method="post">` to the
 * endpoint, with the email field, the request types the registry offers, an optional details
 * field, a honeypot and a submit button. No script, no inline style and no `style` attribute,
 * so the strict Content-Security-Policy needs no loosening (`form-action 'self'` admits the
 * same-origin endpoint); the site styles the `ck-*` classes, and should hide `.ck-hp`.
 */
export function formFragment(doc: Doc, options: FormOptions = {}): string {
  const { t, registry } = doc;
  const section = registry.subjectRequests;
  if (section === undefined) throw new Error('consent-kit: the registry has no subjectRequests section');
  const id = (name: string) => `${options.idPrefix ?? 'ck-sr'}-${name}`;
  const types = SUBJECT_REQUEST_TYPES.filter((type) => section.types.includes(type));
  const notice = [t('subject_request.form.notice', { retention: doc.retention(section.retention) })];
  if (section.requesterEmail !== undefined) notice.push(t('subject_request.form.notice_confirmation'));
  const lines = [
    `<form class="ck-subject-request" method="post" action="${escapeHtml(section.endpoint)}" accept-charset="UTF-8">`,
    `  <input type="hidden" name="locale" value="${escapeHtml(doc.locale)}">`,
    `  <p class="ck-intro">${escapeHtml(t('subject_request.form.intro'))}</p>`,
    '  <div class="ck-field">',
    `    <label for="${id('email')}">${escapeHtml(t('subject_request.form.email'))}</label>`,
    `    <input id="${id('email')}" name="email" type="email" autocomplete="email" required maxlength="${MAX_EMAIL_FIELD_LENGTH}" aria-describedby="${id('email-hint')}">`,
    `    <p id="${id('email-hint')}" class="ck-hint">${escapeHtml(t('subject_request.form.email_hint'))}</p>`,
    '  </div>',
    '  <fieldset class="ck-field">',
    `    <legend>${escapeHtml(t('subject_request.form.type'))}</legend>`,
    ...types.flatMap((type) => [
      '    <div class="ck-choice">',
      `      <input id="${id(`type-${type}`)}" name="type" type="radio" value="${type}" required${types.length === 1 ? ' checked' : ''}>`,
      `      <label for="${id(`type-${type}`)}">${escapeHtml(t(`subject_request.form.type.${type}`))}</label>`,
      '    </div>',
    ]),
    '  </fieldset>',
    '  <div class="ck-field">',
    `    <label for="${id('details')}">${escapeHtml(t('subject_request.form.details'))}</label>`,
    `    <textarea id="${id('details')}" name="details" rows="5" maxlength="${MAX_DETAILS_LENGTH}" aria-describedby="${id('details-hint')}"></textarea>`,
    `    <p id="${id('details-hint')}" class="ck-hint">${escapeHtml(t('subject_request.form.details_hint', { max: MAX_DETAILS_LENGTH }))}</p>`,
    '  </div>',
    '  <div class="ck-hp">',
    `    <label for="${id(HONEYPOT_FIELD)}">${escapeHtml(t('subject_request.form.honeypot'))}</label>`,
    `    <input id="${id(HONEYPOT_FIELD)}" name="${HONEYPOT_FIELD}" type="text" tabindex="-1" autocomplete="off">`,
    '  </div>',
    `  <p class="ck-notice">${escapeHtml(notice.join(' '))}</p>`,
    `  <button type="submit">${escapeHtml(t('subject_request.form.submit'))}</button>`,
    '</form>',
  ];
  return `${lines.join('\n')}\n`;
}

export interface PageOptions {
  /** A stylesheet to link from the page, e.g. "/assets/site.css". Default: none. */
  stylesheet?: string;
}

/** A complete HTML document around `content`, with no script and no inline style. */
function page(doc: Doc, title: string, content: readonly string[], options: PageOptions): string {
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(doc.locale)}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    ...(options.stylesheet === undefined ? [] : [`<link rel="stylesheet" href="${escapeHtml(options.stylesheet)}">`]),
    '</head>',
    '<body>',
    '<main>',
    `<h1>${escapeHtml(title)}</h1>`,
    ...content,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

export interface SubjectRequestPages {
  /** The form, as a complete page. What the handler answers a GET of the endpoint with. */
  form: string;
  /** After a request was sent (the 303 of a POST). The same page whatever the request held. */
  received: string;
  /**
   * What a confirmation link opens: a button that POSTs the token back. `{token}` is filled in
   * by the handler. Opening the link changes nothing, so a mail scanner confirms nothing.
   */
  confirm: string;
  /** After a request was confirmed. */
  confirmed: string;
  /** For a confirmation link that is expired, used or altered. */
  linkInvalid: string;
}

export function pages(doc: Doc, options: PageOptions = {}): SubjectRequestPages {
  const { t } = doc;
  const section = doc.registry.subjectRequests;
  if (section === undefined) throw new Error('consent-kit: the registry has no subjectRequests section');
  const back = `<p><a href="${escapeHtml(section.endpoint)}">${escapeHtml(t('subject_request.page.back'))}</a></p>`;
  const paragraph = (text: string) => `<p>${escapeHtml(text)}</p>`;
  return {
    form: page(doc, t('subject_request.form.title'), [formFragment(doc).trimEnd()], options),
    received: page(
      doc,
      t('subject_request.page.received.title'),
      [paragraph(t('subject_request.page.received.body')), ...(section.requesterEmail === undefined ? [] : [paragraph(t('subject_request.page.received.confirm'))])],
      options,
    ),
    confirm: page(
      doc,
      t('subject_request.page.confirm.title'),
      [
        paragraph(t('subject_request.page.confirm.body')),
        `<form class="ck-subject-request-confirm" method="post" action="${escapeHtml(section.endpoint)}">`,
        '<input type="hidden" name="confirm" value="{token}">',
        `<button type="submit">${escapeHtml(t('subject_request.page.confirm.button'))}</button>`,
        '</form>',
      ],
      options,
    ),
    confirmed: page(doc, t('subject_request.page.confirmed.title'), [paragraph(t('subject_request.page.confirmed.body'))], options),
    linkInvalid: page(doc, t('subject_request.page.link_invalid.title'), [paragraph(t('subject_request.page.link_invalid.body')), back], options),
  };
}

// ---------------------------------------------------------------------------------------------
// Email texts
// ---------------------------------------------------------------------------------------------

/**
 * The emails of one locale, with their `{placeholders}` left for the handler to fill in:
 * `{id}`, `{type}`, `{email}`, `{received}`, `{due}`, `{cookie}`, `{confirmed}`, `{details}`,
 * `{checklist}`, `{link}`, `{days}`, `{count}`, `{items}`.
 */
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

/** `{name}` → itself: lets a phrase keep a placeholder for the server to fill. */
function kept<const Names extends readonly string[]>(...names: Names): Record<Names[number], string> {
  return Object.fromEntries(names.map((name) => [name, `{${name}}`])) as Record<Names[number], string>;
}

export function emailTexts(doc: Doc): SubjectRequestTexts {
  const { t, registry } = doc;
  return {
    typeLabels: { access: t('subject_request.type.access'), erasure: t('subject_request.type.erasure') },
    notification: {
      subject: t('subject_request.email.notification.subject', kept('id', 'type')),
      body: t('subject_request.email.notification.body', kept('type', 'email', 'id', 'received', 'due', 'cookie', 'confirmed', 'details', 'checklist')),
    },
    cookiePresent: t('subject_request.email.cookie_present', kept('count')),
    cookieAbsent: t('subject_request.email.cookie_absent'),
    confirmedPending: t('subject_request.email.confirmed_pending'),
    confirmedNotAsked: t('subject_request.email.confirmed_not_asked'),
    noDetails: t('subject_request.email.no_details'),
    confirmation: {
      subject: t('subject_request.email.confirmation.subject'),
      body: t('subject_request.email.confirmation.body', { ...kept('type', 'days', 'link'), controller: registry.controller.name }),
    },
    reminder: {
      subject: t('subject_request.email.reminder.subject', kept('count')),
      body: t('subject_request.email.reminder.body', kept('days', 'items')),
      item: t('subject_request.email.reminder.item', kept('id', 'type', 'email', 'received', 'due')),
      overdue: t('subject_request.email.reminder.overdue'),
      notNotified: t('subject_request.email.reminder.not_notified'),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The build output
// ---------------------------------------------------------------------------------------------

export interface SubjectRequestLocale {
  texts: SubjectRequestTexts;
  /** Fulfilment checklist per offered request type, plain text. */
  checklists: Partial<Record<SubjectRequestType, string>>;
  pages: SubjectRequestPages;
}

/**
 * What `consent-kit build` writes to `subject-requests.manifest.gen.json`: everything the
 * request handler of @consent-kit/server needs, so that it depends on nothing that runs at
 * build time. Its shape is declared again (and checked) by `parseSubjectRequestManifest`.
 */
export interface SubjectRequestManifest {
  manifestVersion: 1;
  /** `subjectRequests.endpoint`. */
  endpoint: string;
  notify: string;
  types: SubjectRequestType[];
  /** "<n>d" or "<n>y": how long a closed request is kept. */
  retention: string;
  /** The provider of confirmation emails, or `null`: no email goes to the requester. */
  requesterEmail: { processor: string } | null;
  controller: { name: string };
  /** The policy of this build: stored with each request. */
  policyHash: string;
  /** The locale of the emails to `notify`, and of a request that names no locale the manifest has. */
  defaultLocale: string;
  locales: Record<string, SubjectRequestLocale>;
  /** Ids of the phrases used here that no lawyer has reviewed. */
  unreviewedPhrases: string[];
}

export interface SubjectRequestOutputOptions extends Pick<CommonOptions, 'phraseOverrides' | 'reviews' | 'locales'> {
  policyHash: string;
  pages?: PageOptions;
}

export interface SubjectRequestOutputs {
  /** `subject-request-form.<locale>.html` (the fragment) and `subject-request-page.<locale>.html` (a complete page). */
  files: Record<string, string>;
  manifest: SubjectRequestManifest;
}

/** The files and the manifest of a registry with `subjectRequests`; `undefined` without the section. */
export function subjectRequestOutputs(registry: Registry, options: SubjectRequestOutputOptions): SubjectRequestOutputs | undefined {
  const section = registry.subjectRequests;
  if (section === undefined) return undefined;
  const collector = createCollector();
  const shared: Shared = { registry, inputs: { policyHash: options.policyHash, phraseOverrides: options.phraseOverrides, reviews: options.reviews }, collector };
  const resolved = resolveLocales(registry, options.locales, collector, ['subject-requests']).written;
  // A registry in languages the library does not have still gets a working form, in English.
  const written = resolved.length > 0 ? resolved : [{ locale: registry.defaultLocale, phraseLocale: 'en' as const }];
  const defaultLocale = written.some((entry) => entry.locale === registry.defaultLocale) ? registry.defaultLocale : (written[0]?.locale as string);

  const files: Record<string, string> = {};
  const locales: Record<string, SubjectRequestLocale> = {};
  const unreviewed = new Set<string>();
  for (const { locale, phraseLocale } of written) {
    const doc = createDoc(shared, 'subject-requests', locale, phraseLocale);
    const checklists: Partial<Record<SubjectRequestType, string>> = {};
    for (const type of SUBJECT_REQUEST_TYPES) if (section.types.includes(type)) checklists[type] = checklistText(doc, type);
    const localePages = pages(doc, options.pages);
    locales[locale] = { texts: emailTexts(doc), checklists, pages: localePages };
    const marker = `<!-- Generated by consent-kit build from privacy.registry.yaml (policy ${options.policyHash.slice(0, 12)}). Do not edit. -->\n`;
    files[`subject-request-form.${locale}.html`] = marker + formFragment(doc);
    files[`subject-request-page.${locale}.html`] = localePages.form;
    for (const use of doc.phraser.used()) if (use.status === 'draft') unreviewed.add(use.id);
  }
  return {
    files,
    manifest: {
      manifestVersion: 1,
      endpoint: section.endpoint,
      notify: section.notify,
      types: SUBJECT_REQUEST_TYPES.filter((type) => section.types.includes(type)),
      retention: section.retention,
      requesterEmail: section.requesterEmail === undefined ? null : { processor: section.requesterEmail.processor },
      controller: { name: registry.controller.name },
      policyHash: options.policyHash,
      defaultLocale,
      locales,
      unreviewedPhrases: [...unreviewed].sort(compareStrings),
    },
  };
}

/** The fulfilment checklist of one request type in one registry locale, outside a build. */
export function fulfilmentChecklist(registry: Registry, type: SubjectRequestType, options: Pick<CommonOptions, 'phraseOverrides' | 'reviews'> & { locale?: string } = {}): string {
  const collector = createCollector();
  const shared: Shared = { registry, inputs: { policyHash: '', phraseOverrides: options.phraseOverrides, reviews: options.reviews }, collector };
  const locale = options.locale ?? registry.defaultLocale;
  const [entry] = resolveLocales(registry, [locale], collector, ['subject-requests']).written;
  return checklistText(createDoc(shared, 'subject-requests', locale, entry?.phraseLocale ?? 'en'), type);
}
