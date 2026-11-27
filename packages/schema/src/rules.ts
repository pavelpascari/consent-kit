import type { ValidationError } from './errors.ts';
import { EEA_COUNTRIES, isAbsoluteUrl } from './formats.ts';
import type { Artefact, LocalizedText, Registry } from './types.ts';
import { matchVaguePhrase } from './vague.ts';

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
  });

  // --- processors ----------------------------------------------------------
  const processorIds = new Set(registry.processors.map((processor) => processor.id));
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
    if (target !== undefined && /^[a-z][a-z0-9+.-]*:/i.test(target) && !/^https?:\/\//i.test(target)) {
      report(
        'artefact/unsupported-url',
        `${path}/${artefact.kind === 'script' || artefact.kind === 'iframe' ? 'src' : 'url'}`,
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
    point.fields.forEach((field, fieldIndex) => {
      const path = `/collectionPoints/${pointIndex}/fields/${fieldIndex}`;
      checkText(field.notice, `${path}/notice`);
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

  return errors;
}

function declared(section: string, ids: ReadonlySet<string>): string {
  return ids.size === 0
    ? `No ${section} are declared yet; add it under ${section}.`
    : `Add it under ${section}, or use one of: ${[...ids].join(', ')}.`;
}

/** The URL an artefact loads from or sends to, for the kinds that have one. */
function networkUrl(artefact: Artefact): string | undefined {
  switch (artefact.kind) {
    case 'script':
    case 'iframe':
      return artefact.src;
    case 'pixel':
    case 'endpoint':
      return artefact.url;
    default:
      return undefined;
  }
}

function regExpProblem(source: string): string | undefined {
  try {
    new RegExp(source);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
