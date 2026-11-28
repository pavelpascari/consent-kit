import { parseReceiptManifest, policyKey, type ReceiptPolicy } from './manifest.ts';
import { checkReceipt, type ReceiptProblem } from './receipt.ts';
import type { ReceiptStore } from './store.ts';
import { subjectHasher } from './subject.ts';

/** The largest body read, in bytes. A receipt of a registry with twenty purposes is about 1.5 KB. */
export const MAX_RECEIPT_BYTES = 4096;

/** How far the browser's timestamp may be from the server's clock by default: one day. */
export const DEFAULT_MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

export interface ReceiptHandlerOptions {
  /** Where accepted receipts are appended, e.g. `createD1ReceiptStore(env.DB)`. */
  store: ReceiptStore;
  /**
   * The HMAC key `consentId` is hashed with (a string is used as its UTF-8 bytes), at least
   * 32 bytes. Keep it secret (a Worker secret) and keep it as long as the receipts: subject
   * requests find a visitor's receipts by hashing their consent id with it.
   */
  hmacKey: string | Uint8Array | undefined;
  /**
   * The origins of the site's pages, exactly as browsers send them in `Origin`
   * (`https://www.example.com`, no path, no trailing slash).
   */
  allowedOrigins: readonly string[];
  /**
   * The `receipts.manifest.gen.json` that `consent-kit build` writes, or several of them (to
   * keep accepting receipts from pages built before an earlier release). Checked at once.
   */
  manifest: unknown;
  /**
   * The path the handler answers; every other path is a 404. Default: the path of the
   * manifest's `endpoint`.
   */
  path?: string;
  /**
   * Accept a POST that carries no `Origin` header. Default `false`: every browser sends
   * `Origin` with a beacon or a `fetch` POST, so a request without one is not from the banner.
   */
  allowMissingOrigin?: boolean;
  /** How far the browser's timestamp may be from `now()`, in ms. Default one day. */
  maxClockSkewMs?: number;
  /**
   * How long after a later release replaced it a policy is still accepted, in ms. Default
   * unbounded: every released policy in the manifest is accepted, since a page built from it
   * can stay open or cached for as long as it likes, and such a receipt is still a real
   * decision on a real policy. Set it to refuse receipts from long-replaced policies.
   */
  maxSupersededAgeMs?: number;
  /** The server's clock. Default `() => new Date()`. */
  now?: () => Date;
  /** Called when the store fails (the request is answered 503). Default: `console.error`, without the receipt. */
  onStoreError?: (error: unknown) => void;
}

/** Every error code a response can carry, as `{"error": code}`. */
export type ReceiptErrorCode =
  | 'request/not-found'
  | 'request/method-not-allowed'
  | 'request/origin-missing'
  | 'request/origin-forbidden'
  | 'request/unsupported-media-type'
  | 'request/body-too-large'
  | 'request/invalid-json'
  | ReceiptProblem
  | 'server/store-failed'
  | 'server/error';

/** Problems with the shape of the body (400); the others contradict the manifest (422). */
const MALFORMED: ReadonlySet<ReceiptProblem> = new Set([
  'receipt/unexpected-fields',
  'receipt/invalid-consent-id',
  'receipt/invalid-event',
  'receipt/invalid-purposes',
  'receipt/invalid-policy-hash',
  'receipt/invalid-revision',
  'receipt/invalid-timestamp',
  'receipt/duplicate-purpose',
  'receipt/conflicting-purpose',
]);

/** The media types a receipt may arrive as: `sendBeacon` sends `text/plain;charset=UTF-8`. */
const MEDIA_TYPES = new Set(['text/plain', 'application/json']);

/**
 * Builds the receiving end of consent receipts: a Fetch API handler that answers `POST` to
 * the receipt path with 204 once the receipt is valid and appended to the store, and with a
 * 4xx and `{"error": code}` (never echoing the input) otherwise, storing nothing.
 *
 * Throws at once on a missing or short HMAC key, a malformed manifest or allowed origin, so
 * that a misconfigured Worker fails every request instead of accepting receipts it cannot
 * store safely.
 */
export function createReceiptHandler(options: ReceiptHandlerOptions): (request: Request) => Promise<Response> {
  const hash = subjectHasher(options.hmacKey);
  const allowed = allowedOriginSet(options.allowedOrigins);
  const manifests = (Array.isArray(options.manifest) ? options.manifest : [options.manifest]).map(parseReceiptManifest);
  if (manifests.length === 0) throw new Error('consent-kit: no receipt manifest given');
  const path = options.path ?? endpointPath(manifests.map((manifest) => manifest.endpoint));
  // A policy is its hash at a revision. Listed more than once (several manifests, or a policy
  // released twice), it must have the same purposes each time, and is as live as its latest
  // listing: `null` (not replaced) wins over any time.
  const policies = new Map<string, ReceiptPolicy>();
  for (const policy of manifests.flatMap((manifest) => manifest.policies)) {
    const key = policyKey(policy.policyHash, policy.revision);
    const known = policies.get(key);
    if (known === undefined) {
      policies.set(key, policy);
      continue;
    }
    if (canonical(known.consentPurposes) !== canonical(policy.consentPurposes) || canonical([...known.otherPurposes].sort()) !== canonical([...policy.otherPurposes].sort())) {
      throw new Error(`consent-kit: two receipt manifests disagree about policy ${policy.policyHash} at revision ${policy.revision}`);
    }
    const supersededAt = known.supersededAt === null || policy.supersededAt === null ? null : known.supersededAt > policy.supersededAt ? known.supersededAt : policy.supersededAt;
    policies.set(key, { ...known, supersededAt });
  }
  const hashes = new Set([...policies.values()].map((policy) => policy.policyHash));
  const maxClockSkewMs = options.maxClockSkewMs ?? DEFAULT_MAX_CLOCK_SKEW_MS;
  const maxSupersededAgeMs = options.maxSupersededAgeMs ?? Number.POSITIVE_INFINITY;
  if (!(maxSupersededAgeMs >= 0)) throw new Error('consent-kit: maxSupersededAgeMs must be a non-negative number of milliseconds');
  const now = options.now ?? (() => new Date());
  const onStoreError = options.onStoreError ?? ((error: unknown) => console.error('consent-kit: storing a consent receipt failed', error));
  const store = options.store;

  return async (request) => {
    const origin = request.headers.get('Origin');
    const corsOrigin = origin !== null && allowed.has(origin) ? origin : null;
    const respond = (status: number, error?: ReceiptErrorCode, extra: Record<string, string> = {}): Response => {
      const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin', ...extra });
      // Lets the `fetch` fallback of a cross-origin page read the answer; a beacon ignores it.
      if (corsOrigin !== null) headers.set('Access-Control-Allow-Origin', corsOrigin);
      if (error === undefined) return new Response(null, { status, headers });
      headers.set('Content-Type', 'application/json');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(JSON.stringify({ error }), { status, headers });
    };

    try {
      if (new URL(request.url).pathname !== path) return respond(404, 'request/not-found');
      if (request.method !== 'POST') return respond(405, 'request/method-not-allowed', { Allow: 'POST' });
      if (origin === null) {
        if (options.allowMissingOrigin !== true) return respond(403, 'request/origin-missing');
      } else if (corsOrigin === null) {
        return respond(403, 'request/origin-forbidden');
      }
      if (!acceptableMediaType(request.headers.get('Content-Type'))) return respond(415, 'request/unsupported-media-type');

      const bytes = await readAtMost(request, MAX_RECEIPT_BYTES);
      if (bytes === null) return respond(413, 'request/body-too-large');
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
      } catch {
        return respond(400, 'request/invalid-json');
      }

      const receivedAt = now();
      const checked = checkReceipt(body, { policies, hashes, now: receivedAt, maxClockSkewMs, maxSupersededAgeMs });
      if (!checked.ok) return respond(MALFORMED.has(checked.problem) ? 400 : 422, checked.problem);

      const { receipt } = checked;
      const subjectHash = await hash(receipt.consentId);
      try {
        await store.append({
          subjectHash,
          event: receipt.event,
          accepted: receipt.accepted,
          rejected: receipt.rejected,
          policyHash: receipt.policyHash,
          revision: receipt.revision,
          clientTimestamp: receipt.timestamp,
          receivedAt: receivedAt.toISOString(),
        });
      } catch (error) {
        onStoreError(error);
        return respond(503, 'server/store-failed');
      }
      return respond(204);
    } catch {
      return respond(500, 'server/error');
    }
  };
}

/** JSON with sorted keys: for comparing purpose maps whatever their key order. */
function canonical(value: Record<string, number> | string[]): string {
  return Array.isArray(value) ? JSON.stringify(value) : JSON.stringify(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function allowedOriginSet(origins: readonly string[]): Set<string> {
  if (!Array.isArray(origins)) throw new Error('consent-kit: allowedOrigins must be an array of origins');
  for (const origin of origins) {
    let parsed: URL | undefined;
    try {
      parsed = new URL(origin);
    } catch {
      parsed = undefined;
    }
    if (parsed === undefined || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== origin) {
      throw new Error(`consent-kit: "${origin}" is not an origin; give it as a browser sends it, e.g. "https://www.example.com"`);
    }
  }
  return new Set(origins);
}

/** The one path every manifest's endpoint names. */
function endpointPath(endpoints: readonly string[]): string {
  const paths = new Set(endpoints.map((endpoint) => new URL(endpoint, 'https://site.invalid').pathname));
  if (paths.size !== 1) throw new Error(`consent-kit: the receipt manifests name different endpoints (${[...paths].join(', ')}); pass \`path\``);
  return [...paths][0] as string;
}

/** `text/plain` or `application/json`, with no parameter other than a UTF-8 charset. */
function acceptableMediaType(header: string | null): boolean {
  if (header === null) return false;
  const [type, ...parameters] = header.split(';').map((part) => part.trim().toLowerCase());
  if (type === undefined || !MEDIA_TYPES.has(type)) return false;
  return parameters.every((parameter) => parameter === '' || /^charset="?utf-8"?$/.test(parameter));
}

/**
 * The body, or `null` once it exceeds `limit` bytes. Reads the stream itself and stops at
 * the limit; `Content-Length` only lets an oversized body be refused without reading it.
 */
async function readAtMost(request: Request, limit: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
