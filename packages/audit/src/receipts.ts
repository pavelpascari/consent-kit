/**
 * Pure logic of the consent-receipts check: what one decision's receipt must say, and the
 * findings for what a decision actually sent. The receipt format is the one
 * `installConsentReceipts` (@consent-kit/storage) sends; see the README.
 */
import { policySnapshot } from '@consent-kit/compiler';
import type { Registry } from '@consent-kit/schema';
import type { Finding } from './types.ts';

/** A POST the page sent to the receipt endpoint. */
export interface SentReceipt {
  /** The request URL. */
  url: string;
  /** The request body as text, or null when Playwright saw none. */
  body: string | null;
  page: string;
  phase: string;
}

export interface ReceiptPurpose {
  purpose: string;
  version: number;
}

export interface ReceiptExpectation {
  event: 'first' | 'change';
  accepted: ReceiptPurpose[];
  rejected: ReceiptPurpose[];
  policyHash: string;
  /** From the consent cookie after the decision; null when it could not be read (then only its presence is checked). */
  consentId?: string | null;
}

/** The fields of a receipt, and no others. */
const FIELDS = ['consentId', 'event', 'accepted', 'rejected', 'policyHash', 'revision', 'timestamp'] as const;

/** What a receipt for a decision that grants exactly `granted` must say. */
export function expectedReceipt(registry: Registry, event: ReceiptExpectation['event'], granted: readonly string[]): ReceiptExpectation {
  const consent = registry.purposes.filter((purpose) => purpose.basis === 'consent').sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const entry = (purpose: { id: string; version: number }): ReceiptPurpose => ({ purpose: purpose.id, version: purpose.version });
  return {
    event,
    accepted: consent.filter((purpose) => granted.includes(purpose.id)).map(entry),
    rejected: consent.filter((purpose) => !granted.includes(purpose.id)).map(entry),
    policyHash: policySnapshot(registry).hash,
  };
}

const list = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map((item) => (typeof item === 'object' && item !== null ? `${String((item as ReceiptPurpose).purpose)}@${String((item as ReceiptPurpose).version)}` : JSON.stringify(item))).join(', ')}]`
    : JSON.stringify(value);

/** Everything wrong with one receipt body, as clauses for a message. Empty: it is a receipt of the documented shape. */
export function receiptProblems(body: string | null, expected: ReceiptExpectation): string[] {
  if (body === null || body === '') return ['it has no body'];
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return ['its body is not JSON'];
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return ['its body is not a JSON object'];
  const receipt = parsed as Record<string, unknown>;
  const problems: string[] = [];

  const extra = Object.keys(receipt).filter((key) => !(FIELDS as readonly string[]).includes(key)).sort();
  if (extra.length > 0) problems.push(`it carries fields a receipt does not have: ${extra.join(', ')}`);
  const missing = FIELDS.filter((key) => !Object.hasOwn(receipt, key));
  if (missing.length > 0) problems.push(`it lacks ${missing.join(', ')}`);

  const { consentId, event, accepted, rejected, policyHash, revision, timestamp } = receipt;
  if (consentId !== undefined) {
    if (typeof consentId !== 'string' || consentId === '') problems.push(typeof consentId === 'string' ? 'consentId is empty' : 'consentId is not a string');
    else if (typeof expected.consentId === 'string' && consentId !== expected.consentId) problems.push(`consentId is "${consentId}", but the consent cookie holds "${expected.consentId}"`);
  }
  if (event !== undefined && event !== expected.event) problems.push(`event is ${JSON.stringify(event)}; expected "${expected.event}"`);
  for (const [name, actual, wanted] of [
    ['accepted', accepted, expected.accepted],
    ['rejected', rejected, expected.rejected],
  ] as const) {
    if (actual !== undefined && JSON.stringify(actual) !== JSON.stringify(wanted)) problems.push(`${name} is ${list(actual)}; expected ${list(wanted)}`);
  }
  if (policyHash !== undefined && policyHash !== expected.policyHash) {
    problems.push(`policyHash is ${JSON.stringify(policyHash)}; expected "${expected.policyHash}", the hash of the audited registry`);
  }
  if (revision !== undefined && !(Number.isSafeInteger(revision) && (revision as number) >= 0)) problems.push(`revision is ${JSON.stringify(revision)}; expected a non-negative integer`);
  if (timestamp !== undefined && !(typeof timestamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(timestamp) && !Number.isNaN(Date.parse(timestamp)))) {
    problems.push(`timestamp is ${JSON.stringify(timestamp)}; expected an ISO 8601 date and time`);
  }
  return problems;
}

/** Findings for one decision: it must have sent exactly one receipt, of the documented shape. `decision` reads "accepting all". */
export function receiptFindings(sent: readonly SentReceipt[], expected: ReceiptExpectation, decision: string, endpoint: string): Finding[] {
  if (sent.length === 0) {
    return [{ severity: 'error', code: 'receipt-missing', message: `${decision} sent no consent receipt to ${endpoint}; every decision must POST exactly one.` }];
  }
  const first = sent[0] as SentReceipt;
  if (sent.length > 1) {
    return [
      {
        severity: 'error',
        code: 'receipt-duplicate',
        message: `${decision} sent ${sent.length} consent receipts to ${endpoint}; every decision must POST exactly one.`,
        page: first.page,
        phase: first.phase,
      },
    ];
  }
  const problems = receiptProblems(first.body, expected);
  if (problems.length === 0) return [];
  return [
    {
      severity: 'error',
      code: 'receipt-malformed',
      message: `the consent receipt sent to ${endpoint} ${first.phase} does not have the documented shape: ${problems.join('; ')}.`,
      page: first.page,
      phase: first.phase,
    },
  ];
}
