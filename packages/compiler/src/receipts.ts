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

/**
 * One released policy, as `consent-kit release` appends it to the lock's history: enough to
 * keep accepting the receipts that pages built from it send, after the lock has moved on.
 */
export interface ReleasedPolicy {
  revision: number;
  policyHash: string;
  /** ISO 8601 timestamp of the release. */
  releasedAt: string;
  /** Consent purpose id to its version, sorted by id. */
  consentPurposes: Record<string, number>;
  /** Ids of the purposes with another lawful basis, sorted. */
  otherPurposes: string[];
  /** Whether builds of this release send receipts (the registry declared `receipts.endpoint`). */
  sendsReceipts: boolean;
}

/** The history entry for a release of `registry`. */
export function releasedPolicy(registry: Registry, release: { policyHash: string; revision: number; releasedAt: string }): ReleasedPolicy {
  return {
    revision: release.revision,
    policyHash: release.policyHash,
    releasedAt: release.releasedAt,
    ...manifestPolicy(registry),
    sendsReceipts: receiptSettings(registry, release) !== undefined,
  };
}

/**
 * One policy a receipt endpoint accepts receipts for: what a build's CookieConsent module
 * sends as `policyHash`, `revision` and purposes. The same shape as `ReceiptPolicy` in
 * @consent-kit/server, declared here so that the compiler does not depend on the server.
 */
export interface ReceiptManifestPolicy {
  policyHash: string;
  revision: number;
  /** Consent purpose id to its version, sorted by id: every receipt names each one exactly once. */
  consentPurposes: Record<string, number>;
  /** Ids of the purposes with another lawful basis, sorted: never part of a receipt. */
  otherPurposes: string[];
  /**
   * When a later release replaced this policy (ISO 8601), or `null` while it may still be
   * live: the build's own policy, and the latest release until this build is deployed.
   */
  supersededAt: string | null;
}

/** What a receipt endpoint needs to know about the registry: `receipts.manifest.gen.json`. */
export interface ReceiptManifest {
  manifestVersion: 1;
  /** `receipts.endpoint`, exactly as declared. */
  endpoint: string;
  /** The policy of this build first, then every released policy that sent receipts, newest first. */
  policies: ReceiptManifestPolicy[];
}

export interface ReceiptManifestOptions {
  /** CookieConsent's revision of this build. */
  revision: number;
  /**
   * Every release so far, oldest first (the lock's `history`): pages built from any of them
   * may still be open, or cached, and send their receipts.
   */
  history?: readonly ReleasedPolicy[];
}

/**
 * The receipt manifest of a build, or `undefined` when the registry declares no receipt
 * endpoint. A receipt endpoint accepts a receipt only for a policy listed here, with
 * exactly that policy's consent purposes and versions.
 *
 * A policy is its hash at a revision: the same registry released at two revisions is listed
 * twice. A policy released more than once (a change that was later reverted) is listed once,
 * replaced at the time its latest release was.
 */
export function receiptManifest(registry: Registry, options: ReceiptManifestOptions): ReceiptManifest | undefined {
  const settings = receiptSettings(registry, options);
  if (settings === undefined) return undefined;
  const policies = new Map<string, ReceiptManifestPolicy>();
  const add = (policy: ReceiptManifestPolicy) => {
    const key = `${policy.policyHash}:${policy.revision}`;
    const known = policies.get(key);
    if (known === undefined) policies.set(key, policy);
    else known.supersededAt = later(known.supersededAt, policy.supersededAt);
  };
  add({ policyHash: settings.policyHash, revision: settings.revision, ...manifestPolicy(registry), supersededAt: null });
  const history = options.history ?? [];
  for (let index = history.length - 1; index >= 0; index--) {
    const release = history[index] as ReleasedPolicy;
    if (!release.sendsReceipts) continue;
    add({
      policyHash: release.policyHash,
      revision: release.revision,
      consentPurposes: { ...release.consentPurposes },
      otherPurposes: [...release.otherPurposes],
      supersededAt: history[index + 1]?.releasedAt ?? null,
    });
  }
  return { manifestVersion: 1, endpoint: settings.endpoint, policies: [...policies.values()] };
}

/** The later of two replacement times; `null` (not replaced) is later than any. */
function later(a: string | null, b: string | null): string | null {
  return a === null || b === null ? null : a > b ? a : b;
}

function manifestPolicy(registry: Registry): Pick<ReceiptManifestPolicy, 'consentPurposes' | 'otherPurposes'> {
  const consentIds = consentPurposeIds(registry);
  const consentPurposes: Record<string, number> = {};
  const otherPurposes: string[] = [];
  for (const purpose of sortById(registry.purposes)) {
    if (consentIds.has(purpose.id)) consentPurposes[purpose.id] = purpose.version;
    else otherPurposes.push(purpose.id);
  }
  return { consentPurposes, otherPurposes };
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
