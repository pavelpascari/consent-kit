/**
 * The receipt manifest: what `consent-kit build` writes to `receipts.manifest.gen.json`
 * when the registry declares `receipts.endpoint`. The handler accepts a receipt only for a
 * policy listed in it, with exactly that policy's consent purposes and versions.
 *
 * The shape is declared again here (the compiler has its own copy) so that this package
 * depends on nothing that runs at build time.
 */

/** One policy receipts are accepted for: what a build's CookieConsent module sends. */
export interface ReceiptPolicy {
  /** `policySnapshot(registry).hash`: lowercase hex SHA-256. */
  readonly policyHash: string;
  /** CookieConsent's revision of the build. */
  readonly revision: number;
  /** Consent purpose id to its version: every receipt names each one exactly once. */
  readonly consentPurposes: Readonly<Record<string, number>>;
  /** Ids of the purposes with another lawful basis: never part of a receipt. */
  readonly otherPurposes: readonly string[];
  /**
   * When a later release replaced this policy (ISO 8601), or `null` while it may still be
   * live. Only `maxSupersededAgeMs` reads it.
   */
  readonly supersededAt: string | null;
}

export interface ReceiptManifest {
  readonly manifestVersion: 1;
  /** `receipts.endpoint`, exactly as the registry declares it. */
  readonly endpoint: string;
  /** The policy of the build first, then every released policy that sent receipts, newest first. */
  readonly policies: readonly ReceiptPolicy[];
}

const HEX_64 = /^[0-9a-f]{64}$/;
const MANIFEST_KEYS = ['endpoint', 'manifestVersion', 'policies'];
const POLICY_KEYS = ['consentPurposes', 'otherPurposes', 'policyHash', 'revision', 'supersededAt'];
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Checks a manifest (typically an imported `receipts.manifest.gen.json`, whose type is
 * wider than this) and returns it typed. Throws on anything malformed: a handler must not
 * start on a manifest it cannot trust.
 */
export function parseReceiptManifest(value: unknown): ReceiptManifest {
  const fail = (problem: string): never => {
    throw new Error(`consent-kit: invalid receipt manifest: ${problem}`);
  };
  if (!isRecord(value)) return fail('not an object');
  if (!sameKeys(value, MANIFEST_KEYS)) return fail(`expected exactly the keys ${MANIFEST_KEYS.join(', ')}`);
  if (value.manifestVersion !== 1) return fail('manifestVersion must be 1');
  if (typeof value.endpoint !== 'string' || value.endpoint === '') return fail('endpoint must be a non-empty string');
  if (!Array.isArray(value.policies) || value.policies.length === 0) return fail('policies must be a non-empty array');
  const policies = value.policies.map((policy, index): ReceiptPolicy => {
    const at = `policies[${index}]`;
    if (!isRecord(policy) || !sameKeys(policy, POLICY_KEYS)) return fail(`${at} must have exactly the keys ${POLICY_KEYS.join(', ')}`);
    if (typeof policy.policyHash !== 'string' || !HEX_64.test(policy.policyHash)) return fail(`${at}.policyHash must be 64 lowercase hex digits`);
    if (!isCount(policy.revision, 0)) return fail(`${at}.revision must be a non-negative integer`);
    if (!isRecord(policy.consentPurposes)) return fail(`${at}.consentPurposes must be an object`);
    const consentPurposes: Record<string, number> = {};
    for (const [id, version] of Object.entries(policy.consentPurposes)) {
      if (!isCount(version, 1)) return fail(`${at}.consentPurposes.${id} must be a positive integer`);
      consentPurposes[id] = version;
    }
    if (Object.keys(consentPurposes).length === 0) return fail(`${at}.consentPurposes is empty: there is nothing to record`);
    const other = policy.otherPurposes;
    if (!Array.isArray(other) || !other.every((id): id is string => typeof id === 'string')) return fail(`${at}.otherPurposes must be an array of ids`);
    if (other.some((id) => Object.hasOwn(consentPurposes, id))) return fail(`${at} lists a purpose both as a consent purpose and as another one`);
    const supersededAt = policy.supersededAt;
    if (supersededAt !== null && (typeof supersededAt !== 'string' || !ISO_TIMESTAMP.test(supersededAt) || Number.isNaN(Date.parse(supersededAt)))) {
      return fail(`${at}.supersededAt must be null or an ISO 8601 UTC timestamp`);
    }
    return { policyHash: policy.policyHash, revision: policy.revision, consentPurposes, otherPurposes: [...other], supersededAt };
  });
  return { manifestVersion: 1, endpoint: value.endpoint, policies };
}

/** `${policyHash}:${revision}`: how the handler looks a policy up. */
export function policyKey(policyHash: string, revision: number): string {
  return `${policyHash}:${revision}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether `value` has exactly these own keys (`expected` sorted). */
export function sameKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && keys.every((key, index) => key === expected[index]);
}

export function isCount(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}
