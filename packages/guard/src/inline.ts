import { INLINE_RUNTIME_HEAD, INLINE_RUNTIME_TAIL } from './runtime.gen.ts';
import type { InlineGuardOptions } from './types.ts';

/** JSON that is safe inside an inline `<script>`: no `</script>`, no `<!--`, no raw line separators. */
function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Source of a self-contained IIFE that installs the guard. Inline it as the
 * first thing in `<head>`, before any other script.
 *
 * The runtime is not serialised at run time. `runtime.gen.ts` holds `runtime.ts`
 * precompiled to minified ES2019 (see `scripts/generate-runtime.ts`), so the
 * output is the same bytes whether this package is loaded from source or from
 * `dist`, by Node, a test runner or a bundler. The CSP hash of the inline
 * script depends on that.
 */
export function renderInlineGuard(options: InlineGuardOptions): string {
  const config = {
    manifest: options.manifest,
    mode: options.mode,
    reportUrl: options.reportUrl,
    sampleRate: options.sampleRate,
    consentCookieName: options.consentCookieName,
    observeNetwork: options.observeNetwork,
  };
  return ';' + INLINE_RUNTIME_HEAD + scriptSafeJson(config) + INLINE_RUNTIME_TAIL;
}
