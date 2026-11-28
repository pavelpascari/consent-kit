import { createHash } from 'node:crypto';
import { compile, contentSecurityPolicy, guardManifest, policySnapshot, receiptManifest, type ContentSecurityPolicy, type ReceiptManifestOptions } from '@consent-kit/compiler';
import { subjectRequestOutputs, type PhraseOverrides } from '@consent-kit/documents';
import { renderInlineGuard, type GuardMode } from '@consent-kit/guard';
import type { Registry } from '@consent-kit/schema';
import { renderStorageModule } from '@consent-kit/storage';

export const GUARD_MODES: readonly GuardMode[] = ['throw', 'record', 'report', 'enforce'];
export const DEFAULT_GUARD_MODE: GuardMode = 'enforce';
export const DEFAULT_OUT_DIR = 'src/consent.gen';

export const INLINE_GUARD_FILE = 'guard.inline.js';
export const HEADERS_FILE = '_headers';
export const STORAGE_MODULE_FILE = 'storage.gen.ts';
/** What a receipt endpoint (@consent-kit/server) checks receipts against. Only with `receipts.endpoint`. */
export const RECEIPTS_MANIFEST_FILE = 'receipts.manifest.gen.json';
/**
 * What the subject request handler (@consent-kit/server) is configured with. Only with
 * `subjectRequests`, as are the `subject-request-form.<locale>.html` fragments and the
 * `subject-request-page.<locale>.html` pages.
 */
export const SUBJECT_REQUESTS_MANIFEST_FILE = 'subject-requests.manifest.gen.json';

export interface BuildOptions {
  /** The pending revision: what CookieConsent compares a visitor's stored consent against. */
  revision: number;
  guardMode: GuardMode;
  reportUrl?: string;
  /** Every release so far (the lock's history): the receipt manifest keeps accepting their receipts. */
  history?: ReceiptManifestOptions['history'];
  /** The project's wording for library phrases (`phrases` of privacy.documents.json), for the request form and emails. */
  phraseOverrides?: PhraseOverrides;
}

/** Every generated file as filename → contents, in a stable order. Performs no I/O. */
export function buildOutputs(registry: Registry, options: BuildOptions): Record<string, string> {
  const compiled = compile(registry, { revision: options.revision });
  const guard = renderInlineGuard({
    manifest: guardManifest(registry),
    mode: options.guardMode,
    reportUrl: options.reportUrl,
  });
  // The guard is meant to be inlined verbatim as the first script in <head>, so
  // the CSP must allow exactly this text; without the hash it would block it.
  const guardFile = `${guard}\n`;
  const csp = contentSecurityPolicy(registry, {
    inlineScriptHashes: [createHash('sha256').update(guardFile, 'utf8').digest('base64')],
  });
  const files: Record<string, string> = {
    ...compiled,
    'csp.json': `${JSON.stringify(csp, null, 2)}\n`,
    [INLINE_GUARD_FILE]: guardFile,
    [STORAGE_MODULE_FILE]: renderStorageModule(registry),
    [HEADERS_FILE]: headersFile(csp),
  };
  const manifest = receiptManifest(registry, { revision: options.revision, history: options.history });
  if (manifest !== undefined) files[RECEIPTS_MANIFEST_FILE] = `${JSON.stringify(manifest, null, 2)}\n`;
  const requests = subjectRequestOutputs(registry, { policyHash: policySnapshot(registry).hash, phraseOverrides: options.phraseOverrides });
  if (requests !== undefined) {
    Object.assign(files, requests.files);
    files[SUBJECT_REQUESTS_MANIFEST_FILE] = `${JSON.stringify(requests.manifest, null, 2)}\n`;
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * A `_headers` fragment (Netlify / Cloudflare Pages format) that sets the policy on every
 * path: under `Content-Security-Policy`, or `Content-Security-Policy-Report-Only` when the
 * registry asks for report-only, plus `Reporting-Endpoints` when a `report-to` group has a URL.
 * A plain string is taken as the value of an enforcing `Content-Security-Policy` header.
 */
export function headersFile(csp: Pick<ContentSecurityPolicy, 'headerName' | 'header' | 'reportingEndpoints'> | string): string {
  const policy = typeof csp === 'string' ? { headerName: 'Content-Security-Policy', header: csp, reportingEndpoints: undefined } : csp;
  const lines = [`  ${policy.headerName}: ${policy.header}`];
  if (policy.reportingEndpoints !== undefined) lines.push(`  Reporting-Endpoints: ${policy.reportingEndpoints}`);
  return `/*\n${lines.join('\n')}\n`;
}

export type FileStatus = 'created' | 'updated' | 'unchanged';

/** Compares generated contents with what is on disk (`null` = file missing). */
export function planWrites(
  outputs: Readonly<Record<string, string>>,
  existing: (name: string) => string | null,
): { name: string; status: FileStatus }[] {
  return Object.entries(outputs).map(([name, contents]) => {
    const current = existing(name);
    return { name, status: current === null ? 'created' : current === contents ? 'unchanged' : 'updated' };
  });
}
