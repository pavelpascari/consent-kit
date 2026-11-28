import { resolvePresets, validateRegistry, type PresetDefinition, type Registry, type RegistrySource } from '@consent-kit/schema';

export interface AdoptOptions {
  /** Parameter values. Default: every parameter's `example`. */
  with?: Record<string, string>;
  /** Locales of the host registry. Default: `['en']`. */
  locales?: string[];
}

/**
 * A minimal registry that adopts one preset and nothing else: one purpose per
 * slot (with the slot's expected basis, or consent), the preset's processor
 * and its artefacts. This is "what the preset declares", as a plain registry:
 * the version check diffs two of them, and the fixture run audits against one.
 *
 * Throws when the preset cannot be expanded or expands to an invalid registry;
 * both are faults in the preset.
 */
export function adoptPreset(preset: PresetDefinition, options: AdoptOptions = {}): Registry {
  const locales = options.locales ?? ['en'];
  const text = (value: string) => Object.fromEntries(locales.map((locale) => [locale, value]));
  const source: RegistrySource = {
    version: 1,
    controller: { name: 'Preset host', contact: 'privacy@host.example', dpo: false, supervisoryAuthority: { name: 'Example Data Protection Authority' } },
    locales,
    defaultLocale: locales[0] as string,
    purposes: Object.entries(preset.purposes).map(([slot, spec]) => ({
      id: slot,
      version: 1,
      basis: spec.expectedBasis ?? 'consent',
      title: text(slot),
      description: text(`Purpose slot ${slot} of a preset.`),
      dataCategories: [],
      retention: 'session',
      ...(spec.expectedBasis === 'legitimate_interest' ? { legitimateInterest: text(`Interest pursued with purpose slot ${slot}.`) } : {}),
      automatedDecisionMaking: false as const,
      dataSubjects: ['visitors'],
    })),
    processors: [],
    artefacts: [],
    collectionPoints: [],
    // A host that asks for consent has to say where receipts go; the preset's declarations do not depend on it.
    ...(Object.values(preset.purposes).some((spec) => (spec.expectedBasis ?? 'consent') === 'consent') ? { receipts: { endpoint: '/consent-receipts' } } : {}),
    presets: [
      {
        use: preset.id,
        version: preset.version,
        purposes: Object.fromEntries(Object.keys(preset.purposes).map((slot) => [slot, slot])),
        with: options.with ?? Object.fromEntries(Object.entries(preset.parameters).map(([name, spec]) => [name, spec.example])),
      },
    ],
  };
  const fail = (errors: { message: string }[]): never => {
    throw new Error(`preset "${preset.id}@${preset.version}" does not expand to a valid registry: ${errors.map((error) => error.message).join('; ')}`);
  };
  const resolved = resolvePresets(source, [preset]);
  if (!resolved.ok) return fail(resolved.errors);
  const validated = validateRegistry(resolved.registry);
  return validated.ok ? validated.registry : fail(validated.errors);
}
