import type { Registry } from '@consent-kit/schema';
import { consentCategoriesOf, consentPurposeIds, consentServiceOf, escapeHtml } from './internal.ts';

/**
 * The HTML for a declared script artefact, per CookieConsent's scripts management.
 *
 * - Bound to one consent purpose: an inert tag CookieConsent activates on consent,
 *   `<script type="text/plain" data-category data-service data-src>`.
 *   `data-service` is the processor id (the service key in the generated config
 *   and `GuardEntry.service` in the guard manifest) and is omitted when the
 *   artefact has no processor. CookieConsent then activates the tag only while
 *   that service is enabled in that category.
 * - No consent purposes: a normal executable `<script src>`.
 * - Several consent purposes: throws. CookieConsent's `data-category` holds a
 *   single category, so it cannot express "all of these"; emitting one of them
 *   would run the script without the others' consent.
 *
 * Throws when the id is unknown or not a script artefact.
 */
export function consentScriptTag(registry: Registry, artefactId: string): string {
  const artefact = registry.artefacts.find((a) => a.id === artefactId);
  if (!artefact) throw new Error(`consent-kit: no artefact with id "${artefactId}"`);
  if (artefact.kind !== 'script') {
    throw new Error(`consent-kit: artefact "${artefactId}" is a ${artefact.kind}, not a script`);
  }

  const categories = consentCategoriesOf(artefact, consentPurposeIds(registry));
  const [category] = categories;
  if (category === undefined) return `<script src="${escapeHtml(artefact.src)}"></script>`;
  if (categories.length > 1) {
    throw new Error(
      `consent-kit: script "${artefactId}" is bound to several consent purposes (${categories.join(', ')}); ` +
        `CookieConsent's data-category takes exactly one. Bind the script to a single consent purpose.`,
    );
  }

  const attributes = ['type="text/plain"', `data-category="${escapeHtml(category)}"`];
  const service = consentServiceOf(artefact, categories);
  if (service !== undefined) attributes.push(`data-service="${escapeHtml(service)}"`);
  attributes.push(`data-src="${escapeHtml(artefact.src)}"`);
  return `<script ${attributes.join(' ')}></script>`;
}
