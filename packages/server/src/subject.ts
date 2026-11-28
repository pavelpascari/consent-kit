/** The shortest HMAC key accepted, in bytes: the output size of SHA-256. */
export const MIN_KEY_BYTES = 32;

/**
 * The bytes of an HMAC key: a string as its UTF-8 bytes. Throws at once when the key is missing
 * or shorter than `MIN_KEY_BYTES`, so that a handler never starts without one.
 */
export function hmacKeyBytes(key: string | Uint8Array | undefined | null): Uint8Array<ArrayBuffer> {
  if (key === undefined || key === null || key === '') {
    throw new Error('consent-kit: the HMAC key for consent receipts is missing (set it as a secret, e.g. `wrangler secret put RECEIPTS_HMAC_KEY`)');
  }
  const bytes: Uint8Array<ArrayBuffer> = typeof key === 'string' ? new TextEncoder().encode(key) : new Uint8Array(key);
  if (bytes.byteLength < MIN_KEY_BYTES) {
    throw new Error(`consent-kit: the HMAC key for consent receipts is ${bytes.byteLength} bytes; it needs at least ${MIN_KEY_BYTES} (e.g. \`openssl rand -base64 48\`)`);
  }
  return bytes;
}

/**
 * Returns the function that turns a `consentId` into the subject hash that is stored in its
 * place: HMAC-SHA-256(key, consentId) as lowercase hex, via WebCrypto. The same key always
 * gives the same hash, which is what lets a later subject request (access or erasure by
 * consent id) find a visitor's receipts; so the key must be kept as long as the receipts.
 *
 * A string key is used as its UTF-8 bytes. Throws at once when the key is missing or shorter
 * than `MIN_KEY_BYTES`, so that a handler never starts without one.
 */
export function subjectHasher(key: string | Uint8Array | undefined | null): (consentId: string) => Promise<string> {
  const bytes = hmacKeyBytes(key);
  let imported: Promise<CryptoKey> | undefined;
  return async (consentId) => {
    imported ??= crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', await imported, new TextEncoder().encode(consentId));
    return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  };
}
