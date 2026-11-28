import { isCount, isRecord, policyKey, sameKeys, type ReceiptPolicy } from './manifest.ts';

export interface ReceiptPurpose {
  purpose: string;
  version: number;
}

/** A receipt that passed every check, as `@consent-kit/storage` sends it. Purposes sorted by id. */
export interface Receipt {
  consentId: string;
  event: 'first' | 'change';
  accepted: ReceiptPurpose[];
  rejected: ReceiptPurpose[];
  policyHash: string;
  revision: number;
  timestamp: string;
}

/** Why a receipt is refused. Each is answered with `{"error": code}` and nothing is stored. */
export type ReceiptProblem =
  /** Not exactly the seven fields of a receipt. */
  | 'receipt/unexpected-fields'
  | 'receipt/invalid-consent-id'
  | 'receipt/invalid-event'
  | 'receipt/invalid-purposes'
  | 'receipt/invalid-policy-hash'
  | 'receipt/invalid-revision'
  | 'receipt/invalid-timestamp'
  /** The timestamp is further from the server's clock than the handler allows. */
  | 'receipt/timestamp-out-of-range'
  /** No policy in the manifest has this hash. */
  | 'receipt/unknown-policy'
  /** The hash is known, with another revision. */
  | 'receipt/revision-mismatch'
  /** The policy was replaced longer ago than the handler allows (`maxSupersededAgeMs`). */
  | 'receipt/policy-superseded'
  | 'receipt/unknown-purpose'
  /** A purpose of the policy whose lawful basis is not consent. */
  | 'receipt/not-consent-purpose'
  /** Not the version this policy has for the purpose. */
  | 'receipt/version-mismatch'
  /** A purpose listed twice in `accepted` or twice in `rejected`. */
  | 'receipt/duplicate-purpose'
  /** A purpose both accepted and rejected. */
  | 'receipt/conflicting-purpose'
  /** A consent purpose of the policy in neither list. */
  | 'receipt/missing-purpose';

export type ReceiptCheck = { ok: true; receipt: Receipt } | { ok: false; problem: ReceiptProblem };

/** The seven fields of a receipt, sorted. */
const RECEIPT_KEYS = ['accepted', 'consentId', 'event', 'policyHash', 'rejected', 'revision', 'timestamp'];
const PURPOSE_KEYS = ['purpose', 'version'];
/**
 * CookieConsent's `consentId` is a UUID. Anything URL-safe up to 128 characters is accepted,
 * so that a change of format in CookieConsent does not lose receipts; it is only ever hashed.
 */
const CONSENT_ID = /^[A-Za-z0-9._~-]{1,128}$/;
const HEX_64 = /^[0-9a-f]{64}$/;
/** Exactly what `Date.prototype.toISOString` produces, which is what the browser sends. */
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export interface CheckContext {
  /** By `policyKey(hash, revision)`. */
  policies: ReadonlyMap<string, ReceiptPolicy>;
  /** Every policy hash of the manifest, whatever its revision. */
  hashes: ReadonlySet<string>;
  now: Date;
  maxClockSkewMs: number;
  /** How long after a later release replaced it a policy is still accepted, in ms. */
  maxSupersededAgeMs: number;
}

/** Checks a parsed JSON body against the manifest. Pure. */
export function checkReceipt(body: unknown, context: CheckContext): ReceiptCheck {
  const refuse = (problem: ReceiptProblem): ReceiptCheck => ({ ok: false, problem });
  if (!isRecord(body) || !sameKeys(body, RECEIPT_KEYS)) return refuse('receipt/unexpected-fields');
  const { consentId, event, accepted, rejected, policyHash, revision, timestamp } = body;

  if (typeof consentId !== 'string' || !CONSENT_ID.test(consentId)) return refuse('receipt/invalid-consent-id');
  if (event !== 'first' && event !== 'change') return refuse('receipt/invalid-event');
  const acceptedList = purposeList(accepted);
  const rejectedList = purposeList(rejected);
  if (acceptedList === null || rejectedList === null) return refuse('receipt/invalid-purposes');
  if (typeof policyHash !== 'string' || !HEX_64.test(policyHash)) return refuse('receipt/invalid-policy-hash');
  if (!isCount(revision, 0)) return refuse('receipt/invalid-revision');
  if (typeof timestamp !== 'string' || !ISO_TIMESTAMP.test(timestamp)) return refuse('receipt/invalid-timestamp');
  const time = Date.parse(timestamp);
  // The round trip refuses dates that do not exist, such as 2026-02-30.
  if (Number.isNaN(time) || new Date(time).toISOString() !== timestamp) return refuse('receipt/invalid-timestamp');
  if (Math.abs(time - context.now.getTime()) > context.maxClockSkewMs) return refuse('receipt/timestamp-out-of-range');

  const policy = context.policies.get(policyKey(policyHash, revision));
  if (policy === undefined) return refuse(context.hashes.has(policyHash) ? 'receipt/revision-mismatch' : 'receipt/unknown-policy');
  if (policy.supersededAt !== null && context.now.getTime() - Date.parse(policy.supersededAt) > context.maxSupersededAgeMs) {
    return refuse('receipt/policy-superseded');
  }

  const seen = new Map<string, 'accepted' | 'rejected'>();
  for (const [list, items] of [['accepted', acceptedList], ['rejected', rejectedList]] as const) {
    for (const { purpose, version } of items) {
      if (!Object.hasOwn(policy.consentPurposes, purpose)) {
        return refuse(policy.otherPurposes.includes(purpose) ? 'receipt/not-consent-purpose' : 'receipt/unknown-purpose');
      }
      if (policy.consentPurposes[purpose] !== version) return refuse('receipt/version-mismatch');
      const earlier = seen.get(purpose);
      if (earlier !== undefined) return refuse(earlier === list ? 'receipt/duplicate-purpose' : 'receipt/conflicting-purpose');
      seen.set(purpose, list);
    }
  }
  if (seen.size !== Object.keys(policy.consentPurposes).length) return refuse('receipt/missing-purpose');

  return {
    ok: true,
    receipt: { consentId, event, accepted: sorted(acceptedList), rejected: sorted(rejectedList), policyHash, revision, timestamp },
  };
}

/** An array of `{ purpose, version }` with nothing else, or `null`. */
function purposeList(value: unknown): ReceiptPurpose[] | null {
  if (!Array.isArray(value)) return null;
  const out: ReceiptPurpose[] = [];
  for (const item of value) {
    if (!isRecord(item) || !sameKeys(item, PURPOSE_KEYS)) return null;
    if (typeof item.purpose !== 'string' || !isCount(item.version, 1)) return null;
    out.push({ purpose: item.purpose, version: item.version });
  }
  return out;
}

function sorted(purposes: ReceiptPurpose[]): ReceiptPurpose[] {
  return [...purposes].sort((a, b) => (a.purpose < b.purpose ? -1 : a.purpose > b.purpose ? 1 : 0));
}
