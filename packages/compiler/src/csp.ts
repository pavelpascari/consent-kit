import type { Registry } from '@consent-kit/schema';
import { compareStrings, originOf } from './internal.ts';

export type CspDirective = 'script-src' | 'frame-src' | 'connect-src' | 'img-src';

export interface ContentSecurityPolicyOptions {
  /**
   * Adds `'nonce-<placeholder>'` to `script-src`, for the server or adapter to
   * replace per response (e.g. "{{CSP_NONCE}}"). Letters, digits and `{}_-.` only.
   */
  noncePlaceholder?: string;
  /**
   * Base64 SHA-256 digests of inline scripts to allow in `script-src`, e.g. the
   * inline guard. Each must be the digest of the script element's exact text.
   */
  inlineScriptHashes?: string[];
}

export interface ContentSecurityPolicy {
  directives: Record<CspDirective, string[]>;
  /** The `Content-Security-Policy` header value. */
  header: string;
}

const DIRECTIVE_BY_KIND: Record<'script' | 'iframe' | 'endpoint' | 'pixel', CspDirective> = {
  script: 'script-src',
  iframe: 'frame-src',
  endpoint: 'connect-src',
  pixel: 'img-src',
};

const DIRECTIVES: CspDirective[] = ['script-src', 'frame-src', 'connect-src', 'img-src'];

/**
 * The outer boundary (declared vs. undeclared): each directive is `'self'` plus
 * the sorted union of declared origins for its artefact kind, regardless of
 * consent. Site-relative URLs are covered by `'self'`. Per-consent switching is
 * the gates' job, not the CSP's.
 *
 * Origin-level on purpose, unlike the guard manifest, which keeps the declared
 * paths: CSP path matching is unreliable as a boundary (it is ignored after a
 * redirect, and a path source without a trailing slash matches one exact file),
 * and vendors move files within their origin. So a path nothing declares on a
 * declared origin passes the CSP; the guard and the audit report it as undeclared.
 */
export function contentSecurityPolicy(registry: Registry, options: ContentSecurityPolicyOptions = {}): ContentSecurityPolicy {
  const origins: Record<CspDirective, Set<string>> = {
    'script-src': new Set(),
    'frame-src': new Set(),
    'connect-src': new Set(),
    'img-src': new Set(),
  };
  for (const artefact of registry.artefacts) {
    if (artefact.kind === 'cookie' || artefact.kind === 'storage') continue;
    const url = artefact.kind === 'script' || artefact.kind === 'iframe' ? artefact.src : artefact.url;
    const origin = originOf(url);
    if (origin !== null) origins[DIRECTIVE_BY_KIND[artefact.kind]].add(origin);
  }

  const { noncePlaceholder } = options;
  if (noncePlaceholder !== undefined && !/^[A-Za-z0-9{}_.-]+$/.test(noncePlaceholder)) {
    throw new Error(`consent-kit: invalid CSP nonce placeholder "${noncePlaceholder}"`);
  }

  const hashes = options.inlineScriptHashes ?? [];
  for (const hash of hashes) {
    if (!/^[A-Za-z0-9+/]{43}=$/.test(hash)) throw new Error(`consent-kit: invalid SHA-256 script hash "${hash}"`);
  }

  const directives = {} as Record<CspDirective, string[]>;
  for (const directive of DIRECTIVES) {
    const sources = ["'self'"];
    if (directive === 'script-src' && noncePlaceholder !== undefined) sources.push(`'nonce-${noncePlaceholder}'`);
    if (directive === 'script-src') sources.push(...[...hashes].sort(compareStrings).map((hash) => `'sha256-${hash}'`));
    sources.push(...[...origins[directive]].sort(compareStrings));
    directives[directive] = sources;
  }
  const header = DIRECTIVES.map((d) => `${d} ${directives[d].join(' ')}`).join('; ');
  return { directives, header };
}
