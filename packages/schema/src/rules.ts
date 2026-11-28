import type { ValidationError } from './errors.ts';
import {
  CSP_DIRECTIVES,
  EEA_COUNTRIES,
  EMAIL_PATTERN,
  MAX_EMAIL_LENGTH,
  SUBJECT_REQUEST_RETENTION_PATTERN,
  isAbsoluteUrl,
  isCspSource,
  locateUrl,
  pathCovers,
} from './formats.ts';
import { MIN_PHONE_DIGITS, PHONE_PATTERN, VAT_ID_PATTERN } from './imprint.ts';
import { SUBJECT_REQUESTS_PURPOSE_ID, SUBJECT_REQUEST_TYPES } from './subject-requests.ts';
import type { Artefact, LocalizedText, Registry } from './types.ts';
import { durationEvent, parseDuration } from './diff/duration.ts';
import { matchVaguePhrase, matchVagueReason } from './vague.ts';

/** CookieConsent's read-only category, which the compiler generates itself. */
export const RESERVED_PURPOSE_ID = 'necessary';

/**
 * Semantic rules: everything a JSON Schema cannot express.
 * Only called with input that already passed the schema, so shapes are trusted.
 * Rules the schema already enforces (an artefact with no purpose, a field
 * with no purpose, retention and duration formats) are reported from there.
 */
export function checkSemanticRules(registry: Registry): ValidationError[] {
  const errors: ValidationError[] = [];
  const report = (rule: ValidationError['rule'], path: string, message: string) =>
    errors.push({ rule, path, message });

  // --- duplicate ids -------------------------------------------------------
  const sections = ['purposes', 'processors', 'artefacts', 'collectionPoints'] as const;
  for (const section of sections) {
    const firstSeenAt = new Map<string, number>();
    registry[section].forEach((entry, index) => {
      const first = firstSeenAt.get(entry.id);
      if (first === undefined) {
        firstSeenAt.set(entry.id, index);
        return;
      }
      report(
        'id/duplicate',
        `/${section}/${index}/id`,
        `Id "${entry.id}" is already used by /${section}/${first}. Ids must be unique within ${section}; rename one of them.`,
      );
    });
  }

  // --- locales -------------------------------------------------------------
  if (!registry.locales.includes(registry.defaultLocale)) {
    report(
      'locale/default-not-declared',
      '/defaultLocale',
      `defaultLocale "${registry.defaultLocale}" is not in locales [${registry.locales.join(', ')}]. Add it to locales or pick one of the declared locales.`,
    );
  }
  const checkText = (text: LocalizedText | undefined, path: string) => {
    if (text === undefined) return;
    for (const locale of registry.locales) {
      if (!(locale in text)) {
        report(
          'locale/missing-text',
          path,
          `Missing "${locale}" text. Every localized text must cover all declared locales [${registry.locales.join(', ')}]; add a "${locale}" entry.`,
        );
      }
    }
    for (const locale of Object.keys(text)) {
      if (!registry.locales.includes(locale)) {
        report(
          'locale/undeclared-text',
          `${path}/${locale}`,
          `Locale "${locale}" is not declared. Add it to the top-level locales list or remove this text.`,
        );
      }
    }
  };

  // --- controller ----------------------------------------------------------
  const { controller } = registry;
  if (controller.dpo === undefined) {
    report(
      'controller/dpo-not-stated',
      '/controller',
      'The controller does not say whether a data protection officer is designated. Add "dpo: { contact: <email or address> }" (name optional) under controller, or "dpo: false" if none is designated.',
    );
  }
  if (controller.supervisoryAuthority === undefined) {
    report(
      'controller/missing-supervisory-authority',
      '/controller',
      'The controller names no supervisory authority, which the privacy policy needs for the right to lodge a complaint. Add "supervisoryAuthority: { name: <authority>, url: <its website> }" under controller.',
    );
  }

  // --- glossaries ----------------------------------------------------------
  checkText(registry.securityMeasures, '/securityMeasures');
  for (const [id, category] of Object.entries(registry.dataCategories ?? {})) checkText(category.title, `/dataCategories/${id}/title`);
  for (const [id, category] of Object.entries(registry.dataSubjectCategories ?? {})) checkText(category.title, `/dataSubjectCategories/${id}/title`);
  for (const [id, text] of Object.entries(registry.retentionEvents ?? {})) checkText(text, `/retentionEvents/${id}`);
  const glossary = (map: object | undefined) => (map === undefined ? undefined : new Set(Object.keys(map)));
  const dataCategoryIds = glossary(registry.dataCategories);
  const dataSubjectIds = glossary(registry.dataSubjectCategories);
  const retentionEventIds = glossary(registry.retentionEvents);
  const processorIds = new Set(registry.processors.map((processor) => processor.id));
  const referencedProcessors = new Set<string>();

  // --- purposes ------------------------------------------------------------
  const purposeIds = new Set(registry.purposes.map((purpose) => purpose.id));
  const consentPurposeIds = new Set(
    registry.purposes.filter((purpose) => purpose.basis === 'consent').map((purpose) => purpose.id),
  );
  registry.purposes.forEach((purpose, index) => {
    const path = `/purposes/${index}`;
    checkText(purpose.title, `${path}/title`);
    checkText(purpose.description, `${path}/description`);

    if (purpose.id === RESERVED_PURPOSE_ID) {
      report(
        'purpose/reserved-id',
        `${path}/id`,
        `Purpose id "${RESERVED_PURPOSE_ID}" is reserved: the banner uses it for the always-on group that lists purposes without a toggle. Rename this purpose, e.g. to "essential".`,
      );
    }

    if (purpose.basis === 'consent') {
      if (purpose.default !== undefined && purpose.default !== 'denied') {
        report(
          'purpose/consent-default-not-denied',
          `${path}/default`,
          `Consent purpose "${purpose.id}" defaults to "${purpose.default}". Consent must be opt-in: set default to "denied" or remove it.`,
        );
      }
      for (const [locale, text] of Object.entries(purpose.description)) {
        const phrase = matchVaguePhrase(text);
        if (phrase !== undefined) {
          report(
            'purpose/vague-text',
            `${path}/description/${locale}`,
            `The description of consent purpose "${purpose.id}" is just the stock phrase "${phrase}", which is too vague for valid consent. Say what is done, with which data, and why.`,
          );
        }
      }
    } else if (purpose.default !== undefined) {
      report(
        'purpose/default-on-non-consent',
        `${path}/default`,
        `Purpose "${purpose.id}" has basis "${purpose.basis}", which has no toggle, so default is meaningless. Remove default, or change the basis to "consent".`,
      );
    }

    checkText(purpose.legitimateInterest, `${path}/legitimateInterest`);
    if (purpose.basis === 'legitimate_interest' && purpose.legitimateInterest === undefined) {
      report(
        'purpose/missing-legitimate-interest',
        path,
        `Purpose "${purpose.id}" is based on legitimate interests but does not state the interest pursued (Art. 13(1)(d) GDPR). Add "legitimateInterest" with one text per locale [${registry.locales.join(', ')}], e.g. "en: Keeping the form free of automated abuse."`,
      );
    }
    if (purpose.basis !== 'legitimate_interest' && purpose.legitimateInterest !== undefined) {
      report(
        'purpose/legitimate-interest-on-other-basis',
        `${path}/legitimateInterest`,
        `Purpose "${purpose.id}" has basis "${purpose.basis}" but states a legitimate interest, which no document would print. Remove legitimateInterest, or change the basis to "legitimate_interest".`,
      );
    }

    if (purpose.automatedDecisionMaking === undefined) {
      report(
        'purpose/adm-not-stated',
        path,
        `Purpose "${purpose.id}" does not say whether automated decision-making, including profiling, takes place (Art. 13(2)(f) GDPR). Add "automatedDecisionMaking: false", or "automatedDecisionMaking: { logic: {…}, consequences: {…} }" with one text per locale.`,
      );
    } else if (purpose.automatedDecisionMaking !== false) {
      checkText(purpose.automatedDecisionMaking.logic, `${path}/automatedDecisionMaking/logic`);
      checkText(purpose.automatedDecisionMaking.consequences, `${path}/automatedDecisionMaking/consequences`);
    }

    if (purpose.dataSubjects === undefined) {
      report(
        'purpose/missing-data-subjects',
        path,
        `Purpose "${purpose.id}" names no category of data subjects (Art. 30(1)(c) GDPR). Add "dataSubjects" with at least one id, e.g. "dataSubjects: [visitors]".`,
      );
    }
    (purpose.dataSubjects ?? []).forEach((subject, subjectIndex) => {
      if (dataSubjectIds !== undefined && !dataSubjectIds.has(subject)) {
        report(
          'purpose/unknown-data-subject',
          `${path}/dataSubjects/${subjectIndex}`,
          `Purpose "${purpose.id}" uses the data subject category "${subject}", which dataSubjectCategories does not declare. ${declared('dataSubjectCategories', dataSubjectIds)}`,
        );
      }
    });
    purpose.dataCategories.forEach((category, categoryIndex) => {
      if (dataCategoryIds !== undefined && !dataCategoryIds.has(category)) {
        report(
          'purpose/unknown-data-category',
          `${path}/dataCategories/${categoryIndex}`,
          `Purpose "${purpose.id}" uses the data category "${category}", which the top-level dataCategories map does not declare. ${declared('dataCategories', dataCategoryIds)}`,
        );
      }
    });
    const retentionEvent = durationEvent(parseDuration(purpose.retention));
    if (retentionEvent !== undefined && retentionEventIds !== undefined && !retentionEventIds.has(retentionEvent)) {
      report(
        'purpose/unknown-retention-event',
        `${path}/retention`,
        `The retention of purpose "${purpose.id}" refers to the event "${retentionEvent}", which retentionEvents does not declare. ${declared('retentionEvents', retentionEventIds)}`,
      );
    }
    (purpose.processors ?? []).forEach((processorId, processorIndex) => {
      referencedProcessors.add(processorId);
      if (!processorIds.has(processorId)) {
        report(
          'purpose/unknown-processor',
          `${path}/processors/${processorIndex}`,
          `Purpose "${purpose.id}" lists processor "${processorId}", which is not declared. ${declared('processors', processorIds)}`,
        );
      }
    });
  });

  // --- processors ----------------------------------------------------------
  registry.processors.forEach((processor, index) => {
    if (!EEA_COUNTRIES.has(processor.country) && processor.transferMechanism === undefined) {
      report(
        'processor/missing-transfer-mechanism',
        `/processors/${index}`,
        `Processor "${processor.id}" is in ${processor.country}, outside the EU/EEA, and has no transferMechanism. Set transferMechanism to one of adequacy, scc, dpf, bcr.`,
      );
    }
  });

  // --- artefacts -----------------------------------------------------------
  registry.artefacts.forEach((artefact, index) => {
    const path = `/artefacts/${index}`;
    checkText(artefact.description, `${path}/description`);

    artefact.purposes.forEach((purposeId, purposeIndex) => {
      if (!purposeIds.has(purposeId)) {
        report(
          'artefact/unknown-purpose',
          `${path}/purposes/${purposeIndex}`,
          `Artefact "${artefact.id}" references purpose "${purposeId}", which is not declared. ${declared('purposes', purposeIds)}`,
        );
      }
    });

    const target = networkUrl(artefact);
    const location = target === undefined ? undefined : locateUrl(target);
    const targetPath = `${path}/${artefact.kind === 'pixel' || artefact.kind === 'endpoint' ? 'url' : 'src'}`;
    if (location?.where === 'invalid') {
      report(
        'artefact/unsupported-url',
        targetPath,
        `The URL ${JSON.stringify(target)} of artefact "${artefact.id}" cannot be used: ${location.problem}. Write an http(s) URL such as "https://cdn.example/tag.js", or a site-relative path such as "/js/app.js".`,
      );
    } else if (location?.where === 'remote' && !/^https?:$/.test(location.url.protocol)) {
      report(
        'artefact/unsupported-url',
        targetPath,
        `Artefact "${artefact.id}" points at ${target}. Only http(s) URLs and site-relative paths can be gated and listed in the Content-Security-Policy; use one of those.`,
      );
    }

    if (artefact.kind === 'script') {
      const consentPurposes = artefact.purposes.filter((id) => consentPurposeIds.has(id));
      if (consentPurposes.length > 1) {
        report(
          'script/multiple-consent-purposes',
          `${path}/purposes`,
          `Script "${artefact.id}" is bound to ${consentPurposes.length} consent purposes (${consentPurposes.join(', ')}), but the banner can only gate a script on one. Bind it to a single consent purpose, or split it into one script per purpose.`,
        );
      }
    }

    if (artefact.kind === 'stylesheet' || artefact.kind === 'font' || artefact.kind === 'media') {
      const consentPurposes = artefact.purposes.filter((id) => consentPurposeIds.has(id));
      if (consentPurposes.length > 0) {
        report(
          'artefact/consent-not-enforceable',
          `${path}/purposes`,
          `The ${artefact.kind} "${artefact.id}" is bound to the consent purpose${consentPurposes.length === 1 ? '' : 's'} ${consentPurposes.join(', ')}, but nothing can hold it back until consent: the banner only manages <script> tags, the guard does not see <link>, CSS url() or <video> loads, and the Content-Security-Policy is the same before and after a decision. Host the file yourself (then it needs no declaration), bind it to a purpose with another lawful basis that you can defend, or load it from a consent-gated script.`,
        );
      }
    }

    if (artefact.processor === undefined) {
      const url = networkUrl(artefact);
      if (url !== undefined && isAbsoluteUrl(url)) {
        report(
          'artefact/third-party-without-processor',
          path,
          `Artefact "${artefact.id}" loads from or sends to ${url}, a third party, but has no processor. Declare the vendor under processors and set processor to its id.`,
        );
      }
    } else if (!processorIds.has(artefact.processor)) {
      report(
        'artefact/unknown-processor',
        `${path}/processor`,
        `Artefact "${artefact.id}" references processor "${artefact.processor}", which is not declared. ${declared('processors', processorIds)}`,
      );
    }

    if ((artefact.kind === 'cookie' || artefact.kind === 'storage') && artefact.pattern !== undefined) {
      const problem = regExpProblem(artefact.pattern);
      if (problem !== undefined) {
        report(
          'artefact/invalid-pattern',
          `${path}/pattern`,
          `Pattern "${artefact.pattern}" of artefact "${artefact.id}" is not a valid regular expression (${problem}). Fix the expression, or use ${artefact.kind === 'cookie' ? 'name' : 'key'} for an exact match.`,
        );
      }
    }
  });

  // --- collection points ---------------------------------------------------
  registry.collectionPoints.forEach((point, pointIndex) => {
    const seen = new Set<string>();
    checkText(point.title, `/collectionPoints/${pointIndex}/title`);
    point.fields.forEach((field, fieldIndex) => {
      const path = `/collectionPoints/${pointIndex}/fields/${fieldIndex}`;
      checkText(field.notice, `${path}/notice`);
      checkText(field.consequence, `${path}/consequence`);
      if (field.provision === undefined) {
        report(
          'collection-field/missing-provision',
          path,
          `Field "${field.name}" of collection point "${point.id}" does not say whether providing it is required (Art. 13(2)(e) GDPR). Add "provision: statutory" (the law requires it), "provision: contractual" (a contract requires it, or it is needed to enter into one) or "provision: voluntary".`,
        );
      } else if (field.provision !== 'voluntary' && field.consequence === undefined) {
        report(
          'collection-field/missing-consequence',
          path,
          `Field "${field.name}" of collection point "${point.id}" is ${field.provision} but does not say what happens when it is not provided (Art. 13(2)(e) GDPR). Add "consequence" with one text per locale [${registry.locales.join(', ')}], e.g. "en: Without it we cannot reply."`,
        );
      }
      if (seen.has(field.name)) {
        report(
          'collection-point/duplicate-field',
          `${path}/name`,
          `Collection point "${point.id}" declares field "${field.name}" more than once. Keep one entry per field.`,
        );
      }
      seen.add(field.name);
      if (!purposeIds.has(field.purpose)) {
        report(
          'collection-field/unknown-purpose',
          `${path}/purpose`,
          `Field "${field.name}" of collection point "${point.id}" references purpose "${field.purpose}", which is not declared. ${declared('purposes', purposeIds)}`,
        );
      }
    });
  });

  // --- content security policy ------------------------------------------------
  const csp = registry.csp;
  const allowed = new Set<string>();
  (csp?.allow ?? []).forEach((entry, index) => {
    const path = `/csp/allow/${index}`;
    if (!(CSP_DIRECTIVES as readonly string[]).includes(entry.directive)) {
      report(
        'csp/unknown-directive',
        `${path}/directive`,
        `"${entry.directive}" is not a directive of the generated Content-Security-Policy. Use one of: ${CSP_DIRECTIVES.join(', ')}.`,
      );
    }
    entry.sources.forEach((source, sourceIndex) => {
      const sourcePath = `${path}/sources/${sourceIndex}`;
      if (source === "'none'") {
        report('csp/redundant-source', sourcePath, `'none' allows nothing, so it cannot loosen ${entry.directive}. Remove it; csp.allow only ever adds sources.`);
      } else if (!isCspSource(source)) {
        report(
          'csp/invalid-source',
          sourcePath,
          `${JSON.stringify(source)} is not a CSP source expression. Write one source per list item, exactly as it appears in the header: a quoted keyword such as "'unsafe-inline'", a scheme such as "data:", or a host such as "https://cdn.example" or "*.example.org".`,
        );
      } else if (allowed.has(`${entry.directive} ${source}`)) {
        report('csp/redundant-source', sourcePath, `${source} is already allowed for ${entry.directive} by an earlier csp.allow entry. Keep one, with one reason.`);
      }
      allowed.add(`${entry.directive} ${source}`);
    });
  });
  if (csp?.reportUri !== undefined) {
    const uri = csp.reportUri;
    // Decided by parsing: "//host", "/\\host" and a URL with a tab in it all leave the site, whatever they look like.
    const location = locateUrl(uri);
    const problem =
      location.where === 'invalid'
        ? location.problem
        : /[;,"]/.test(uri)
          ? 'it contains ";", "," or a double quote, which would end the directive in the header'
          : location.where === 'remote' && !/^https?:$/.test(location.url.protocol)
            ? 'it is not an http(s) URL'
            : undefined;
    if (problem !== undefined) {
      report('csp/invalid-report-uri', '/csp/reportUri', `csp.reportUri ${JSON.stringify(uri)} cannot be used: ${problem}. Write an http(s) URL, or a site-relative path such as "/csp-reports".`);
    } else if (location.where === 'remote' && !registry.artefacts.some((artefact) => artefact.kind === 'endpoint' && covers(artefact.url, location.url))) {
      report(
        'csp/undeclared-report-endpoint',
        '/csp/reportUri',
        `csp.reportUri sends every violation report, with the visitor's IP address and the page URL, to ${uri}, which no endpoint artefact declares. Add an artefact with "kind: endpoint", "url: ${uri}", its processor and a purpose.`,
      );
    }
  }

  // --- consent receipts --------------------------------------------------------
  const receipts = registry.receipts;
  if (receipts === undefined) {
    if (consentPurposeIds.size > 0) {
      report(
        'receipts/not-stated',
        '',
        `The registry asks for consent (${[...consentPurposeIds].join(', ')}) but does not say where the proof of each decision goes. Add "receipts: { endpoint: /consent-receipts }" (a path or https URL your site answers with a POST handler), or, if this site keeps no receipts, "receipts: { optOut: { reason: <why> } }", which is reported on every check and audit.`,
      );
    }
  } else if ('optOut' in receipts) {
    const phrase = matchVagueReason(receipts.optOut.reason);
    if (phrase !== undefined) {
      report(
        'receipts/vague-reason',
        '/receipts/optOut/reason',
        `${phrase === '' ? 'The reason for keeping no consent receipts says nothing' : `The reason for keeping no consent receipts is just "${phrase}"`}. Say why this site can do without proof of its visitors' decisions, e.g. where else they are recorded, or the ticket that tracks adding an endpoint.`,
      );
    }
  } else {
    const { endpoint } = receipts;
    const location = locateUrl(endpoint);
    const problem =
      location.where === 'invalid' ? location.problem : location.where === 'remote' && location.url.protocol !== 'https:' ? 'it is not an https URL' : undefined;
    if (problem !== undefined) {
      report(
        'receipts/invalid-endpoint',
        '/receipts/endpoint',
        `receipts.endpoint ${JSON.stringify(endpoint)} cannot be used: ${problem}. Write a site-relative path such as "/consent-receipts", or an https URL.`,
      );
    } else if (location.where === 'remote') {
      // The entry the guard and the audit would match: the longest covering prefix.
      let best: { artefact: Artefact; length: number } | undefined;
      for (const artefact of registry.artefacts) {
        if (artefact.kind !== 'endpoint' || !covers(artefact.url, location.url)) continue;
        const length = (locateUrl(artefact.url) as { url: URL }).url.pathname.length;
        if (best === undefined || length > best.length) best = { artefact, length };
      }
      if (best === undefined) {
        report(
          'receipts/undeclared-endpoint',
          '/receipts/endpoint',
          `receipts.endpoint sends every consent receipt, with the visitor's IP address, to ${endpoint}, which no endpoint artefact declares. Add an artefact with "kind: endpoint", "url: ${endpoint}", its processor and a purpose that is not based on consent.`,
        );
      } else {
        const consentPurposes = best.artefact.purposes.filter((id) => consentPurposeIds.has(id));
        if (consentPurposes.length > 0) {
          report(
            'receipts/endpoint-needs-consent',
            '/receipts/endpoint',
            `receipts.endpoint is declared by endpoint artefact "${best.artefact.id}", which is bound to the consent purpose${consentPurposes.length === 1 ? '' : 's'} ${consentPurposes.join(', ')}. A receipt is sent for a rejection too, so its endpoint cannot wait for consent. Bind "${best.artefact.id}" to a purpose with another lawful basis (e.g. the one that keeps your visitors' privacy choices), or declare a separate endpoint artefact for the receipts.`,
          );
        }
      }
    }
  }

  // --- subject requests -------------------------------------------------------
  const requests = registry.subjectRequests;
  if (requests !== undefined) {
    const location = locateUrl(requests.endpoint);
    if (location.where !== 'site' || /[?#]/.test(requests.endpoint)) {
      const problem =
        location.where === 'invalid'
          ? location.problem
          : location.where === 'remote'
            ? 'it points at another origin, so the browser would not send the consent cookie (cc_cookie) with the request and it could not be tied to that browser\'s consent receipts'
            : 'it carries a query or a fragment, which the handler does not match on';
      report(
        'subject-requests/endpoint-not-same-origin',
        '/subjectRequests/endpoint',
        `subjectRequests.endpoint ${JSON.stringify(requests.endpoint)} cannot be used: ${problem}. Write a site-relative path such as "/privacy/requests" and route it to the handler on the site's own domain.`,
      );
    }
    if (requests.notify.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(requests.notify)) {
      report(
        'subject-requests/invalid-notify',
        '/subjectRequests/notify',
        `subjectRequests.notify ${JSON.stringify(requests.notify)} is not an email address. Write the mailbox every request is sent to, e.g. "privacy@example.com".`,
      );
    }
    requests.types.forEach((type, index) => {
      if ((SUBJECT_REQUEST_TYPES as readonly string[]).includes(type)) return;
      report(
        'subject-requests/unknown-type',
        `/subjectRequests/types/${index}`,
        `"${type}" is not a request type consent-kit handles. Use ${SUBJECT_REQUEST_TYPES.map((known) => `"${known}"`).join(' or ')}; other requests (rectification, objection, portability) still reach the controller's contact.`,
      );
    });
    if (!SUBJECT_REQUEST_RETENTION_PATTERN.test(requests.retention)) {
      report(
        'subject-requests/retention-format',
        '/subjectRequests/retention',
        `subjectRequests.retention ${JSON.stringify(requests.retention)} is not a number of days or years. Write how long a closed request is kept, e.g. "3y" or "400d"; it counts from the day the request is closed.`,
      );
    }
    const processor = requests.requesterEmail?.processor;
    if (processor !== undefined) {
      referencedProcessors.add(processor);
      if (!processorIds.has(processor)) {
        report(
          'subject-requests/unknown-processor',
          '/subjectRequests/requesterEmail/processor',
          `subjectRequests.requesterEmail sends the requester's address to processor "${processor}", which is not declared. ${declared('processors', processorIds)}`,
        );
      }
    }
    registry.purposes.forEach((purpose, index) => {
      if (purpose.id !== SUBJECT_REQUESTS_PURPOSE_ID) return;
      report(
        'subject-requests/purpose-id-taken',
        `/purposes/${index}/id`,
        `Purpose id "${SUBJECT_REQUESTS_PURPOSE_ID}" is the built-in purpose that subjectRequests adds to the documents. Rename this purpose, or remove it and let the built-in one describe the handling of requests.`,
      );
    });
  }

  // --- imprint ----------------------------------------------------------------
  const imprint = registry.imprint;
  if (imprint !== undefined) {
    // A P.O. box is not an address an imprint may give, but nothing here can tell one apart.
    if (controller.address === undefined) {
      report(
        'imprint/missing-controller-address',
        '/controller',
        'An imprint must give the postal address at which the provider is established (§ 5 (1) no. 1 DDG), and it is taken from the controller. Add "address: <street and number, postcode, city>" under controller. A P.O. box is not enough.',
      );
    }
    if (controller.contact.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(controller.contact)) {
      report(
        'imprint/contact-not-email',
        '/controller/contact',
        `controller.contact ${JSON.stringify(controller.contact)} is not an email address. An imprint must give one (§ 5 (1) no. 2 DDG), and it is taken from controller.contact: write the mailbox there, e.g. "hello@example.com".`,
      );
    }
    if (imprint.phone !== undefined && (!PHONE_PATTERN.test(imprint.phone) || imprint.phone.replace(/[^0-9]/g, '').length < MIN_PHONE_DIGITS)) {
      report(
        'imprint/invalid-phone',
        '/imprint/phone',
        `imprint.phone ${JSON.stringify(imprint.phone)} is not a telephone number. Write it with the country code, using only digits, spaces, "+", "-", "/", "." and parentheses, e.g. "+49 30 1234567".`,
      );
    }
    if (imprint.contactForm !== undefined) {
      const location = locateUrl(imprint.contactForm);
      const problem =
        location.where === 'invalid' ? location.problem : location.where === 'remote' && !/^https?:$/.test(location.url.protocol) ? 'it is not an http(s) URL' : undefined;
      if (problem !== undefined) {
        report(
          'imprint/invalid-contact-form',
          '/imprint/contactForm',
          `imprint.contactForm ${JSON.stringify(imprint.contactForm)} cannot be used: ${problem}. Write a site-relative path such as "/contact" or an https URL.`,
        );
      }
    }
    if (imprint.vatId !== undefined && !VAT_ID_PATTERN.test(imprint.vatId)) {
      report(
        'imprint/invalid-vat-id',
        '/imprint/vatId',
        `imprint.vatId ${JSON.stringify(imprint.vatId)} is not a VAT identification number. Write the two-letter country prefix and the number without spaces, e.g. "DE123456789".`,
      );
    }
  }

  // --- unreferenced processors ----------------------------------------------
  // Not reported next to a reference to an undeclared processor: that is most likely this
  // processor's id misspelt, and one error per mistake is enough.
  for (const artefact of registry.artefacts) if (artefact.processor !== undefined) referencedProcessors.add(artefact.processor);
  if ([...referencedProcessors].every((id) => processorIds.has(id))) {
    registry.processors.forEach((processor, index) => {
      if (referencedProcessors.has(processor.id)) return;
      report(
        'processor/unreferenced',
        `/processors/${index}`,
        `Processor "${processor.id}" is used by no artefact and listed by no purpose, so no document can say what it receives data for. Set "processor: ${processor.id}" on its artefacts, add it to "processors" of the purposes whose data it receives, or remove it.`,
      );
    });
  }

  return errors;
}

function declared(section: string, ids: ReadonlySet<string>): string {
  return ids.size === 0
    ? `Nothing is declared under ${section} yet; add it there.`
    : `Add it under ${section}, or use one of: ${[...ids].join(', ')}.`;
}

/** The URL an artefact loads from or sends to, for the kinds that have one. */
function networkUrl(artefact: Artefact): string | undefined {
  switch (artefact.kind) {
    case 'script':
    case 'iframe':
    case 'stylesheet':
    case 'font':
    case 'media':
      return artefact.src;
    case 'pixel':
    case 'endpoint':
      return artefact.url;
    default:
      return undefined;
  }
}

/** True when the declared URL prefix covers `target`: the same origin, and a path under the declared one (`pathCovers`). */
function covers(declaredUrl: string, target: URL): boolean {
  const declared = locateUrl(declaredUrl);
  return declared.where === 'remote' && declared.url.origin === target.origin && pathCovers(declared.url.pathname, target.pathname);
}

function regExpProblem(source: string): string | undefined {
  try {
    new RegExp(source);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
