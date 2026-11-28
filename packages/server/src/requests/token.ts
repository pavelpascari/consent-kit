/**
 * Confirmation tokens: `<request id>.<expiry, seconds since the epoch>.<signature>`, where the
 * signature is HMAC-SHA-256 over a domain-separated message, base64url. Nothing secret is in
 * the token; it only proves that this server issued the link for this request until that time.
 * Single use comes from the store: a request is confirmed once, and a used link finds it
 * confirmed already.
 */

const LABEL = 'consent-kit/subject-request-confirmation/v1';
const ID = /^[0-9a-f]{32}$/;

export interface TokenSigner {
  sign(requestId: string, expiresAt: Date): Promise<string>;
  /** The request id of a well-formed, correctly signed and unexpired token, or `null`. */
  verify(token: string, now: Date): Promise<string | null>;
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export function tokenSigner(keyBytes: Uint8Array<ArrayBuffer>): TokenSigner {
  let imported: Promise<CryptoKey> | undefined;
  const key = () => (imported ??= crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
  const message = (id: string, expires: number) => new TextEncoder().encode(`${LABEL}\n${id}\n${expires}`);
  return {
    async sign(requestId, expiresAt) {
      const expires = Math.floor(expiresAt.getTime() / 1000);
      const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await key(), message(requestId, expires)));
      return `${requestId}.${expires}.${base64url(signature)}`;
    },
    async verify(token, now) {
      if (token.length > 200) return null;
      const [id, expiresText, signatureText, ...rest] = token.split('.');
      if (rest.length > 0 || id === undefined || expiresText === undefined || signatureText === undefined) return null;
      if (!ID.test(id) || !/^[0-9]{1,12}$/.test(expiresText)) return null;
      const signature = fromBase64url(signatureText);
      if (signature === null || signature.byteLength !== 32) return null;
      const expires = Number(expiresText);
      // Constant-time: WebCrypto compares the signature itself.
      const valid = await crypto.subtle.verify('HMAC', await key(), signature, message(id, expires));
      if (!valid || expires * 1000 <= now.getTime()) return null;
      return id;
    },
  };
}
