import type { Registry } from '@consent-kit/schema';
import { consentPurposeIds, originOf, sortById } from './internal.ts';
import { policySnapshot } from './policy.ts';

/**
 * What the generated CookieConsent module hands to `installConsentReceipts`
 * (@consent-kit/storage). The same shape as that package's `ReceiptSettings`; declared here
 * so that the compiler does not depend on the browser runtime.
 */
export interface ReceiptSettings {
  /** `receipts.endpoint`, exactly as declared. */
  endpoint: string;
  /** `policySnapshot(registry).hash`: the version the generated documents print. */
  policyHash: string;
  /** CookieConsent's revision of this build. */
  revision: number;
  /** Consent purpose id to its version, sorted by id. */
  purposes: Record<string, number>;
}

/** The module the generated config imports the receipt runtime from. */
export const RECEIPTS_RUNTIME_MODULE = '@consent-kit/storage';

/**
 * The receipt settings of a build, or `undefined` when the registry declares no receipt
 * endpoint (it opted out, or it has no consent purpose and no `receipts` section).
 */
export function receiptSettings(registry: Registry, options: { revision: number }): ReceiptSettings | undefined {
  const receipts = registry.receipts;
  if (receipts === undefined || !('endpoint' in receipts)) return undefined;
  const consentIds = consentPurposeIds(registry);
  const purposes: Record<string, number> = {};
  for (const purpose of sortById(registry.purposes)) {
    if (consentIds.has(purpose.id)) purposes[purpose.id] = purpose.version;
  }
  return { endpoint: receipts.endpoint, policyHash: policySnapshot(registry).hash, revision: options.revision, purposes };
}

/** The origin receipts are sent to, or `null` for a site-relative endpoint (or none). */
export function receiptOrigin(registry: Registry): string | null {
  const receipts = registry.receipts;
  return receipts !== undefined && 'endpoint' in receipts ? originOf(receipts.endpoint) : null;
}

/**
 * One line on where consent receipts go, for `consent-kit check` and the audit report.
 * `undefined` for a registry without a `receipts` section (it has no consent purpose).
 */
export function describeReceipts(registry: Registry): string | undefined {
  const receipts = registry.receipts;
  if (receipts === undefined) return undefined;
  if ('endpoint' in receipts) return `Consent receipts: one per decision, POSTed to ${receipts.endpoint}.`;
  return `Consent receipts: NOT KEPT. The registry opts out, so no decision of a visitor is recorded beyond the consent cookie in their browser. Reason given: ${receipts.optOut.reason}`;
}
