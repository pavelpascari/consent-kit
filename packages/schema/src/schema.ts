import {
  COOKIE_DURATION_PATTERN,
  COUNTRY_PATTERN,
  CSP_DIRECTIVES,
  ID_PATTERN,
  LOCALE_PATTERN,
  RETENTION_PATTERN,
  STORAGE_DURATION_PATTERN,
} from './formats.ts';
import { REGISTER_TYPES } from './imprint.ts';
import { SUBJECT_REQUEST_TYPES } from './subject-requests.ts';

/**
 * JSON Schema (draft-07) for `privacy.registry.yaml`, i.e. the `Registry` type.
 *
 * Structural rules only. Cross-references, locale coverage and the other
 * semantic rules live in `rules.ts`. `registry.schema.json` at the package
 * root is a copy of this object for editors; a test keeps the two in sync.
 */

const id = { type: 'string', pattern: ID_PATTERN.source };
const nonEmptyString = { type: 'string', minLength: 1 };
const locale = { type: 'string', pattern: LOCALE_PATTERN.source };
const ref = (name: string) => ({ $ref: `#/definitions/${name}` });

const ARTEFACT_KINDS = ['script', 'cookie', 'storage', 'iframe', 'pixel', 'endpoint', 'stylesheet', 'font', 'media'] as const;

function artefact(
  kind: (typeof ARTEFACT_KINDS)[number],
  required: string[],
  properties: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'kind', 'purposes', ...required],
    properties: {
      id,
      kind: { const: kind },
      purposes: {
        description: 'Purpose ids. At least one.',
        type: 'array',
        minItems: 1,
        uniqueItems: true,
        items: id,
      },
      processor: { ...id, description: 'Processor id. Required for anything third-party.' },
      description: ref('localizedText'),
      ...properties,
    },
    ...extra,
  };
}

/** Requires exactly one of the two properties. */
const exactlyOneOf = (a: string, b: string) => ({ oneOf: [{ required: [a] }, { required: [b] }] });

export const registrySchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'consent-kit privacy registry',
  type: 'object',
  additionalProperties: false,
  required: [
    'version',
    'controller',
    'locales',
    'defaultLocale',
    'purposes',
    'processors',
    'artefacts',
    'collectionPoints',
  ],
  properties: {
    version: { description: 'Registry file format version.', const: 1 },
    controller: ref('controller'),
    locales: { type: 'array', minItems: 1, uniqueItems: true, items: locale },
    defaultLocale: locale,
    purposes: { type: 'array', items: ref('purpose') },
    processors: { type: 'array', items: ref('processor') },
    artefacts: { type: 'array', items: ref('artefact') },
    collectionPoints: { type: 'array', items: ref('collectionPoint') },
    dataCategories: {
      description: 'Data category id to its name. Once present, purposes may only use ids declared here.',
      type: 'object',
      propertyNames: { pattern: ID_PATTERN.source },
      additionalProperties: ref('dataCategory'),
    },
    dataSubjectCategories: {
      description: 'Data subject category id to its name. Once present, purposes may only use ids declared here.',
      type: 'object',
      propertyNames: { pattern: ID_PATTERN.source },
      additionalProperties: ref('dataSubjectCategory'),
    },
    retentionEvents: {
      description: 'Retention event id to what happens, worded to follow "after". Once present, retentions may only use events declared here.',
      type: 'object',
      propertyNames: { pattern: ID_PATTERN.source },
      additionalProperties: ref('localizedText'),
    },
    securityMeasures: {
      ...ref('localizedText'),
      description: 'General description of the technical and organisational security measures (Art. 30(1)(g) GDPR).',
    },
    csp: ref('csp'),
    receipts: ref('receipts'),
    subjectRequests: ref('subjectRequests'),
    imprint: ref('imprint'),
    presets: {
      description: 'Adopted provider presets. Each expands into a processor and its artefacts.',
      type: 'array',
      items: ref('presetUse'),
    },
  },
  definitions: {
    localizedText: {
      description: 'One string per locale declared in `locales`.',
      type: 'object',
      minProperties: 1,
      propertyNames: { pattern: LOCALE_PATTERN.source },
      additionalProperties: nonEmptyString,
    },
    controller: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'contact'],
      properties: {
        name: nonEmptyString,
        contact: nonEmptyString,
        address: nonEmptyString,
        dpo: {
          description: 'The data protection officer, or false: none is designated. One of the two is required.',
          oneOf: [
            { const: false },
            {
              type: 'object',
              additionalProperties: false,
              required: ['contact'],
              properties: { name: nonEmptyString, contact: nonEmptyString },
            },
          ],
        },
        supervisoryAuthority: {
          description: 'The supervisory authority complaints go to. Required.',
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: { name: nonEmptyString, url: nonEmptyString, address: nonEmptyString },
        },
        euRepresentative: {
          description: 'Representative in the Union (Art. 27 GDPR), for controllers not established there.',
          type: 'object',
          additionalProperties: false,
          required: ['name', 'contact'],
          properties: { name: nonEmptyString, contact: nonEmptyString, address: nonEmptyString },
        },
      },
    },
    dataCategory: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        title: ref('localizedText'),
        special: { description: 'True for a special category of personal data (Art. 9 GDPR).', type: 'boolean' },
      },
    },
    dataSubjectCategory: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: { title: ref('localizedText') },
    },
    purpose: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'version', 'basis', 'title', 'description', 'dataCategories', 'retention'],
      properties: {
        id,
        version: {
          description: 'Bumped on every material change to this purpose. Starts at 1.',
          type: 'integer',
          minimum: 1,
        },
        basis: {
          enum: [
            'consent',
            'contract',
            'legal_obligation',
            'legitimate_interest',
            'vital_interests',
            'public_task',
          ],
        },
        title: ref('localizedText'),
        description: ref('localizedText'),
        dataCategories: { type: 'array', uniqueItems: true, items: nonEmptyString },
        retention: {
          description: '"session", "until-withdrawn", "<n>d", "<n>y", "<n>d-after-<event>" or "<n>y-after-<event>".',
          type: 'string',
          pattern: RETENTION_PATTERN.source,
        },
        default: {
          description: 'Only for basis "consent", where it must be "denied" (or omitted).',
          enum: ['denied', 'granted'],
        },
        legitimateInterest: {
          ...ref('localizedText'),
          description: 'The interest pursued. Required when basis is "legitimate_interest", and only allowed there.',
        },
        automatedDecisionMaking: {
          description: 'Required: false (no automated decision-making or profiling, Art. 22 GDPR), or its logic and consequences.',
          oneOf: [
            { const: false },
            {
              type: 'object',
              additionalProperties: false,
              required: ['logic', 'consequences'],
              properties: { logic: ref('localizedText'), consequences: ref('localizedText') },
            },
          ],
        },
        dataSubjects: {
          description: 'Required: ids of the categories of data subjects, e.g. "visitors". At least one.',
          type: 'array',
          minItems: 1,
          uniqueItems: true,
          items: id,
        },
        processors: {
          description: 'Processor ids that receive this purpose\'s data without an artefact. [] states that there are none.',
          type: 'array',
          uniqueItems: true,
          items: id,
        },
      },
    },
    processor: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'name', 'country'],
      properties: {
        id,
        name: nonEmptyString,
        role: {
          description: 'Default: "processor".',
          enum: ['processor', 'independent_controller', 'joint_controller'],
        },
        legalEntity: nonEmptyString,
        country: {
          description: 'ISO 3166-1 alpha-2 country code.',
          type: 'string',
          pattern: COUNTRY_PATTERN.source,
        },
        firstParty: { type: 'boolean' },
        transferMechanism: {
          description: 'Required when `country` is outside the EU/EEA.',
          enum: ['adequacy', 'scc', 'dpf', 'bcr'],
        },
        dpaUrl: nonEmptyString,
        privacyUrl: nonEmptyString,
        subjectRequestProcess: nonEmptyString,
      },
    },
    artefact: {
      type: 'object',
      required: ['kind'],
      properties: { kind: { enum: [...ARTEFACT_KINDS] } },
      allOf: ARTEFACT_KINDS.map((kind) => ({
        if: { properties: { kind: { const: kind } }, required: ['kind'] },
        then: ref(`${kind}Artefact`),
      })),
    },
    scriptArtefact: artefact('script', ['src'], {
      src: { ...nonEmptyString, description: 'Absolute URL, or a site-relative path.' },
    }),
    cookieArtefact: artefact(
      'cookie',
      ['duration'],
      {
        name: nonEmptyString,
        pattern: { ...nonEmptyString, description: 'RegExp source, e.g. "^_ga_".' },
        duration: {
          description: '"session" or a duration such as "365d".',
          type: 'string',
          pattern: COOKIE_DURATION_PATTERN.source,
        },
        domain: nonEmptyString,
        sameSite: { enum: ['Strict', 'Lax', 'None'] },
        secure: { type: 'boolean' },
        httpOnly: { type: 'boolean' },
      },
      exactlyOneOf('name', 'pattern'),
    ),
    storageArtefact: artefact(
      'storage',
      ['area'],
      {
        area: { enum: ['local', 'session', 'indexeddb'] },
        key: { ...nonEmptyString, description: 'For indexeddb: the database name.' },
        pattern: { ...nonEmptyString, description: 'RegExp source.' },
        duration: {
          description: '"persistent" or a duration such as "30d".',
          type: 'string',
          pattern: STORAGE_DURATION_PATTERN.source,
        },
      },
      exactlyOneOf('key', 'pattern'),
    ),
    iframeArtefact: artefact('iframe', ['src'], {
      src: { ...nonEmptyString, description: 'Origin or URL prefix the embed loads from.' },
    }),
    pixelArtefact: artefact('pixel', ['url'], { url: nonEmptyString }),
    endpointArtefact: artefact('endpoint', ['url'], {
      url: { ...nonEmptyString, description: 'Origin or URL prefix first-party code sends data to.' },
    }),
    stylesheetArtefact: artefact('stylesheet', ['src'], {
      src: { ...nonEmptyString, description: 'Absolute URL of the stylesheet, or an origin or URL prefix.' },
    }),
    fontArtefact: artefact('font', ['src'], {
      src: { ...nonEmptyString, description: 'Absolute URL of the font file, or an origin or URL prefix.' },
    }),
    mediaArtefact: artefact('media', ['src'], {
      src: { ...nonEmptyString, description: 'Absolute URL of the audio or video file, or an origin or URL prefix.' },
    }),
    csp: {
      description: 'Deviations from the strict Content-Security-Policy that consent-kit generates. Absent: strict and enforced.',
      type: 'object',
      additionalProperties: false,
      properties: {
        allow: {
          description: 'Additional sources per directive, each with a reason.',
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['directive', 'sources', 'reason'],
            properties: {
              directive: { description: `One of: ${CSP_DIRECTIVES.join(', ')}.`, type: 'string' },
              sources: {
                description: "Source expressions as written in the header, e.g. \"'unsafe-inline'\", \"data:\", \"https://cdn.example\".",
                type: 'array',
                minItems: 1,
                uniqueItems: true,
                items: nonEmptyString,
              },
              reason: { ...nonEmptyString, description: 'Why the site needs it.' },
            },
          },
        },
        reportOnly: { description: 'Emit Content-Security-Policy-Report-Only: nothing is blocked.', type: 'boolean' },
        reportUri: { ...nonEmptyString, description: 'report-uri. A third-party URL must be a declared endpoint artefact.' },
        reportTo: { description: 'report-to group name.', type: 'string', pattern: '^[A-Za-z0-9_-]+$' },
        upgradeInsecureRequests: { description: 'false leaves out upgrade-insecure-requests.', type: 'boolean' },
      },
    },
    receipts: {
      description:
        'Where proof of each consent decision goes: an endpoint, or an opt-out with a reason. Required once a purpose is based on consent.',
      type: 'object',
      additionalProperties: false,
      properties: {
        endpoint: {
          ...nonEmptyString,
          description: 'Site-relative path or https URL that receives one JSON receipt per decision. A third-party URL must be a declared endpoint artefact.',
        },
        optOut: {
          description: 'No receipts are sent. Reported by consent-kit check and the audit.',
          type: 'object',
          additionalProperties: false,
          required: ['reason'],
          properties: { reason: { ...nonEmptyString, description: 'Why this site keeps no receipts.' } },
        },
      },
      ...exactlyOneOf('endpoint', 'optOut'),
    },
    subjectRequests: {
      description:
        'Receiving data subject requests through a form on the site. consent-kit receives, records, notifies and reminds; a person answers. Adds the built-in purpose "subject-requests".',
      type: 'object',
      additionalProperties: false,
      required: ['endpoint', 'notify', 'types', 'retention'],
      properties: {
        endpoint: { ...nonEmptyString, description: 'Site-relative path the form posts to, e.g. "/privacy/requests". Never another origin.' },
        notify: { ...nonEmptyString, description: 'The mailbox every request is emailed to, e.g. "privacy@example.com".' },
        types: {
          description: `Which requests the form offers: ${SUBJECT_REQUEST_TYPES.join(', ')}.`,
          type: 'array',
          minItems: 1,
          uniqueItems: true,
          items: nonEmptyString,
        },
        retention: { ...nonEmptyString, description: 'How long a closed request is kept: "<n>d" or "<n>y". Required, no default.' },
        requesterEmail: {
          description: 'Email the requester a confirmation link through this declared processor. Optional.',
          type: 'object',
          additionalProperties: false,
          required: ['processor'],
          properties: { processor: { ...id, description: 'Processor id of the email provider.' } },
        },
      },
    },
    imprint: {
      description:
        'The provider identification ("Impressum", § 5 DDG, § 18 (2) MStV). Its presence generates imprint.<locale>.md. Name, address and email come from controller.',
      type: 'object',
      additionalProperties: false,
      properties: {
        legalForm: { ...nonEmptyString, description: 'Legal form, e.g. "GmbH". Leave it out for a sole trader.' },
        representedBy: {
          description: 'The persons authorised to represent a legal entity, e.g. its managing directors.',
          type: 'array',
          minItems: 1,
          uniqueItems: true,
          items: nonEmptyString,
        },
        phone: { ...nonEmptyString, description: 'A telephone number: the second channel for fast, direct contact next to the email address.' },
        contactForm: { ...nonEmptyString, description: 'Or a contact form as that second channel: an http(s) URL or a site-relative path.' },
        register: {
          description: 'The register the provider is entered in (§ 5 (1) no. 4 DDG).',
          type: 'object',
          additionalProperties: false,
          required: ['type', 'court', 'number'],
          properties: {
            type: { enum: [...REGISTER_TYPES] },
            court: { ...nonEmptyString, description: 'The register court, e.g. "Amtsgericht Charlottenburg".' },
            number: { ...nonEmptyString, description: 'The registration number, e.g. "HRB 123456 B".' },
          },
        },
        vatId: { ...nonEmptyString, description: 'VAT identification number under § 27a UStG, e.g. "DE123456789".' },
        businessId: { ...nonEmptyString, description: 'Business identification number (Wirtschafts-Identifikationsnummer) under § 139c AO.' },
        editorialResponsible: {
          description: 'The person responsible for journalistic-editorial content under § 18 (2) MStV, with their address.',
          type: 'object',
          additionalProperties: false,
          required: ['name', 'address'],
          properties: { name: nonEmptyString, address: nonEmptyString },
        },
      },
    },
    collectionPoint: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'fields'],
      properties: {
        id,
        title: ref('localizedText'),
        description: { ...nonEmptyString, description: 'Internal note; never printed in a document.' },
        fields: { type: 'array', items: ref('collectionField') },
      },
    },
    presetUse: {
      type: 'object',
      additionalProperties: false,
      required: ['use', 'version'],
      properties: {
        use: { ...id, description: 'Preset id in the catalogue, e.g. "plausible".' },
        version: {
          description: 'A major version (1) or an exact version ("1.0.2").',
          type: ['integer', 'string'],
        },
        purpose: { ...id, description: 'Purpose id, for presets with exactly one purpose slot.' },
        purposes: {
          description: 'Preset purpose slot to project purpose id.',
          type: 'object',
          additionalProperties: id,
        },
        with: {
          description: 'Values for the preset\'s parameters.',
          type: 'object',
          additionalProperties: { type: ['string', 'number', 'boolean'] },
        },
        ids: {
          description: 'Renames: default processor or artefact id to the id this project uses.',
          type: 'object',
          additionalProperties: id,
        },
        exclude: {
          description: 'Default ids of preset artefacts this project does not use.',
          type: 'array',
          uniqueItems: true,
          items: id,
        },
        overrides: {
          description: 'Local deviations from the documented defaults, by default id. Always recorded.',
          type: 'object',
          additionalProperties: false,
          properties: {
            processor: { type: 'object' },
            artefacts: { type: 'object', additionalProperties: { type: 'object' } },
          },
        },
      },
    },
    collectionField: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'purpose'],
      properties: {
        name: nonEmptyString,
        purpose: { ...id, description: 'Purpose id this field is collected for.' },
        required: { type: 'boolean' },
        notice: ref('localizedText'),
        provision: {
          description: 'Required: whether the data must be provided (Art. 13(2)(e) GDPR).',
          enum: ['statutory', 'contractual', 'voluntary'],
        },
        consequence: {
          ...ref('localizedText'),
          description: 'What happens if the data is not provided. Required unless provision is "voluntary".',
        },
      },
    },
  },
};
