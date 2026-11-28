import type { Purpose, Registry, SubjectRequestType } from './types.ts';

/** The request types v1 knows, in the order the form offers them. */
export const SUBJECT_REQUEST_TYPES: readonly SubjectRequestType[] = ['access', 'erasure'];

/** Id of the purpose `subjectRequests` adds. No purpose of the registry may use it while the section exists. */
export const SUBJECT_REQUESTS_PURPOSE_ID = 'subject-requests';

/** The retention event the built-in purpose's retention runs from: the request is closed. */
export const SUBJECT_REQUEST_CLOSED_EVENT = 'subject-request-closed';

/** The data categories of the built-in purpose. */
export const SUBJECT_REQUEST_DATA_CATEGORIES = ['requester_email', 'request_details'] as const;

/** The data subject category of the built-in purpose: whoever sends a request. */
export const SUBJECT_REQUEST_DATA_SUBJECT = 'requesters';

/** The built-in purpose without its texts, which the documents take from their phrase library. */
export type BuiltInPurpose = Omit<Purpose, 'title' | 'description'>;

/**
 * The purpose a `subjectRequests` section adds, or `undefined` without one.
 *
 * It is derived, never written into `registry.purposes`: the section is the one declaration,
 * and its changes are classified by the rules for the section (adding the section is not
 * material, lengthening the retention needs a confirmation), not by the stricter rules for a
 * purpose. The documents list it like any other purpose (`@consent-kit/documents`); the banner
 * does not, since nothing in the browser serves it.
 *
 * - basis `legal_obligation`: Art. 12 and 15-17 GDPR oblige the controller to answer, and
 *   Art. 5(2) to be able to show it did;
 * - data: the requester's email address and the request (type, details, dates, outcome);
 * - retention: the section's, counted from the closing of the request;
 * - recipients: the provider of `requesterEmail`, if any, and nobody else.
 */
export function subjectRequestPurpose(registry: Pick<Registry, 'subjectRequests'>): BuiltInPurpose | undefined {
  const section = registry.subjectRequests;
  if (section === undefined) return undefined;
  return {
    id: SUBJECT_REQUESTS_PURPOSE_ID,
    version: 1,
    basis: 'legal_obligation',
    dataCategories: [...SUBJECT_REQUEST_DATA_CATEGORIES],
    retention: `${section.retention}-after-${SUBJECT_REQUEST_CLOSED_EVENT}`,
    automatedDecisionMaking: false,
    dataSubjects: [SUBJECT_REQUEST_DATA_SUBJECT],
    processors: section.requesterEmail === undefined ? [] : [section.requesterEmail.processor],
  };
}
