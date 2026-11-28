import type { LocalizedText, Registry } from '../types.ts';

/**
 * Test helper: fills in the statements the validator requires of every registry
 * (data protection officer, supervisory authority, automated decision-making, data
 * subjects, the legitimate interest, whether a field must be provided, and, when a
 * purpose is based on consent, where receipts go) wherever a
 * fixture leaves them out, with example values. Mutates and returns the registry.
 * Values a fixture sets itself are kept.
 */
export function withRequiredStatements<T extends Registry>(registry: T): T {
  const text = (en: string, de: string): LocalizedText =>
    Object.fromEntries(registry.locales.map((locale) => [locale, locale.startsWith('de') ? de : en]));
  registry.controller.dpo ??= false;
  registry.controller.supervisoryAuthority ??= { name: 'Example Data Protection Authority', url: 'https://dpa.example' };
  for (const purpose of registry.purposes) {
    purpose.automatedDecisionMaking ??= false;
    purpose.dataSubjects ??= ['visitors'];
    if (purpose.basis === 'legitimate_interest') {
      purpose.legitimateInterest ??= text('Keeping the website working as expected.', 'Die Website wie erwartet funktionsfähig zu halten.');
    }
  }
  for (const point of registry.collectionPoints) {
    for (const field of point.fields) field.provision ??= 'voluntary';
  }
  if (registry.purposes.some((purpose) => purpose.basis === 'consent')) registry.receipts ??= { endpoint: '/consent-receipts' };
  return registry;
}
