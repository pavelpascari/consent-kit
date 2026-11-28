import type { Registry } from '@consent-kit/schema';
import { cookieConsentConfig, renderCookieConsentModule, type CookieConsentOptions } from './cookieconsent.ts';
import { contentSecurityPolicy, type ContentSecurityPolicyOptions } from './csp.ts';
import { guardManifest } from './guard.ts';
import { policySnapshot } from './policy.ts';
import { receiptSettings } from './receipts.ts';
import { renderRegistryModule } from './registry-module.ts';

export interface CompileOptions extends CookieConsentOptions, ContentSecurityPolicyOptions {}

export const OUTPUT_FILES = {
  registryModule: 'registry.gen.ts',
  policy: 'policy.json',
  cookieConsentModule: 'cookieconsent.config.gen.ts',
  guardManifest: 'guard-manifest.json',
  csp: 'csp.json',
} as const;

export type OutputFileName = (typeof OUTPUT_FILES)[keyof typeof OUTPUT_FILES];

/** Every build output as filename → contents. Performs no I/O; writing the files is the caller's job. */
export function compile(registry: Registry, options: CompileOptions): Record<OutputFileName, string> {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const { policy, hash } = policySnapshot(registry);
  return {
    [OUTPUT_FILES.registryModule]: renderRegistryModule(registry),
    [OUTPUT_FILES.policy]: json({ hash, policy }),
    [OUTPUT_FILES.cookieConsentModule]: renderCookieConsentModule(cookieConsentConfig(registry, options), { receipts: receiptSettings(registry, options) }),
    [OUTPUT_FILES.guardManifest]: json(guardManifest(registry)),
    [OUTPUT_FILES.csp]: json(contentSecurityPolicy(registry, options)),
  } as Record<OutputFileName, string>;
}
