// What consent-kit derives from one privacy.registry.yaml, computed in the browser (and once at
// build time, for the page's first paint). The same package functions the CLI runs: nothing here
// re-implements consent-kit, it only calls it.
import {
  contentSecurityPolicy,
  cookieConsentConfig,
  describeCspDeviations,
  policySnapshot,
  type ContentSecurityPolicy,
  type GeneratedCookieConsentConfig,
} from '@consent-kit/compiler';
import { generateDocuments, type DocumentsReport } from '@consent-kit/documents';
import { parseRegistry } from '@consent-kit/presets';
import type { Purpose, Registry, ValidationError } from '@consent-kit/schema';

export interface PipelineOk {
  ok: true;
  registry: Registry;
  /** Purposes with `basis: consent`. None: the app needs no banner. */
  consentPurposes: Purpose[];
  /** Ids of the presets that were expanded. */
  presets: string[];
  config: GeneratedCookieConsentConfig;
  csp: ContentSecurityPolicy;
  cspDeviations: string[];
  policyHash: string;
  /** Markdown of the privacy policy and of the cookie table, in the default locale. */
  privacyPolicy: string;
  cookieTable: string;
  documents: DocumentsReport;
  locale: string;
}

export interface PipelineFailed {
  ok: false;
  errors: ValidationError[];
}

export type PipelineResult = PipelineOk | PipelineFailed;

/** Validates the YAML and, when it is valid, derives everything from it. Never throws. */
export function runPipeline(yamlText: string): PipelineResult {
  try {
    return derive(yamlText);
  } catch (error) {
    // A bug in a package, not in the visitor's file; say so instead of showing nothing.
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [{ rule: 'yaml/syntax', path: '', message: `consent-kit failed on this input: ${reason}` } as ValidationError] };
  }
}

function derive(yamlText: string): PipelineResult {
  const parsed = parseRegistry(yamlText);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  const { registry } = parsed;
  const locale = registry.defaultLocale;
  const { hash: policyHash } = policySnapshot(registry);
  const csp = contentSecurityPolicy(registry);
  const generated = generateDocuments(registry, { policyHash, revision: 1, locales: [locale] });
  return {
    ok: true,
    registry,
    consentPurposes: registry.purposes.filter((purpose) => purpose.basis === 'consent'),
    presets: (parsed.presets?.applied ?? []).map((applied) => applied.preset),
    config: cookieConsentConfig(registry, { revision: 1 }),
    csp,
    cspDeviations: describeCspDeviations(csp.deviations),
    policyHash,
    privacyPolicy: generated.files[`privacy-policy.${locale}.md`] ?? '',
    cookieTable: generated.files[`cookies.${locale}.md`] ?? '',
    documents: generated.report,
    locale,
  };
}
