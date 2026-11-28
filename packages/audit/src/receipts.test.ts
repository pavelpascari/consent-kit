import { policySnapshot } from '@consent-kit/compiler';
import { describe, expect, it } from 'vitest';
import { expectedReceipt, receiptFindings, receiptProblems, type ReceiptExpectation, type SentReceipt } from './receipts.ts';
import { SITE, testRegistry } from './testing/registry.ts';

const registry = testRegistry();
const ENDPOINT = `${SITE}/consent-receipts`;
const accepted: ReceiptExpectation = { ...expectedReceipt(registry, 'first', ['analytics', 'media']), consentId: 'id-1' };

function body(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    consentId: 'id-1',
    event: 'first',
    accepted: [{ purpose: 'analytics', version: 1 }, { purpose: 'media', version: 1 }],
    rejected: [],
    policyHash: policySnapshot(registry).hash,
    revision: 1,
    timestamp: '2026-11-28T09:30:00.000Z',
    ...overrides,
  });
}
const sent = (text: string | null, url = ENDPOINT): SentReceipt => ({ url, body: text, page: '/', phase: 'after accepting all' });

describe('expectedReceipt', () => {
  it('lists every consent purpose with its version, accepted or rejected, and the policy hash', () => {
    expect(expectedReceipt(registry, 'change', ['media'])).toEqual({
      event: 'change',
      accepted: [{ purpose: 'media', version: 1 }],
      rejected: [{ purpose: 'analytics', version: 1 }],
      policyHash: policySnapshot(registry).hash,
    });
  });
});

describe('receiptProblems', () => {
  it('accepts a receipt of the documented shape', () => {
    expect(receiptProblems(body(), accepted)).toEqual([]);
  });

  it('refuses anything that is not a JSON object', () => {
    expect(receiptProblems(null, accepted)).toEqual(['it has no body']);
    expect(receiptProblems('consent=1', accepted)).toEqual(['its body is not JSON']);
    expect(receiptProblems('[1]', accepted)).toEqual(['its body is not a JSON object']);
  });

  it('names fields the format does not have: a receipt carries nothing else', () => {
    expect(receiptProblems(body({ userAgent: 'Mozilla/5.0', url: 'https://site.example/?q=1' }), accepted)).toEqual([
      'it carries fields a receipt does not have: url, userAgent',
    ]);
  });

  it('checks every documented field against the decision and the registry', () => {
    const problems = receiptProblems(
      body({ consentId: 'other', event: 'change', accepted: [{ purpose: 'analytics', version: 2 }], rejected: [], policyHash: 'f00', revision: -1, timestamp: 'yesterday' }),
      accepted,
    );
    expect(problems).toEqual([
      'consentId is "other", but the consent cookie holds "id-1"',
      'event is "change"; expected "first"',
      'accepted is [analytics@2]; expected [analytics@1, media@1]',
      `policyHash is "f00"; expected "${policySnapshot(registry).hash}", the hash of the audited registry`,
      'revision is -1; expected a non-negative integer',
      'timestamp is "yesterday"; expected an ISO 8601 date and time',
    ]);
    expect(receiptProblems(body({ consentId: undefined }), accepted)).toEqual(['it lacks consentId']);
  });

  it('only compares the consent id when the cookie could be read', () => {
    expect(receiptProblems(body({ consentId: 'anything' }), { ...accepted, consentId: null })).toEqual([]);
    expect(receiptProblems(body({ consentId: '' }), { ...accepted, consentId: null })).toEqual(['consentId is empty']);
  });
});

describe('receiptFindings', () => {
  it('passes exactly one well-formed receipt', () => {
    expect(receiptFindings([sent(body())], accepted, 'accepting all', ENDPOINT)).toEqual([]);
  });

  it('fails a decision that sent none, or more than one', () => {
    const none = receiptFindings([], accepted, 'accepting all', ENDPOINT);
    expect(none).toMatchObject([{ severity: 'error', code: 'receipt-missing' }]);
    expect(none[0]?.message).toBe(`accepting all sent no consent receipt to ${ENDPOINT}; every decision must POST exactly one.`);
    const twice = receiptFindings([sent(body()), sent(body())], accepted, 'accepting all', ENDPOINT);
    expect(twice).toMatchObject([{ severity: 'error', code: 'receipt-duplicate' }]);
    expect(twice[0]?.message).toContain('sent 2 consent receipts');
  });

  it('fails a malformed receipt, with every problem in one message', () => {
    const findings = receiptFindings([sent(body({ event: 'change', extra: 1 }))], accepted, 'accepting all', ENDPOINT);
    expect(findings).toMatchObject([{ severity: 'error', code: 'receipt-malformed', page: '/', phase: 'after accepting all' }]);
    expect(findings[0]?.message).toBe(
      `the consent receipt sent to ${ENDPOINT} after accepting all does not have the documented shape: it carries fields a receipt does not have: extra; event is "change"; expected "first".`,
    );
  });
});
