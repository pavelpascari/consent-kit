import { locateUrl, pathCovers, type Registry } from '@consent-kit/schema';
import { consentCategoriesOf, consentPurposeIds, consentServiceOf, escapeHtml } from './internal.ts';

export interface ConsentEmbedOptions {
  /** Accessible name of the iframe (`title`). Carried as `data-title` until the embed is activated. */
  title?: string;
  /**
   * The concrete URL to embed, when the artefact's `src` is an origin or a URL
   * prefix (e.g. a player URL with a video id). Must be under the declared `src`.
   * Default: the declared `src` itself.
   */
  src?: string;
  /**
   * HTML shown inside the placeholder until the embed is activated (a notice, an
   * "allow" button). Inserted as given: it is the caller's markup, not escaped.
   */
  placeholder?: string;
}

/**
 * The HTML for a declared iframe artefact: the iframe counterpart of `consentScriptTag`.
 *
 * - Bound to one consent purpose: an inert placeholder,
 *   `<div data-ck-embed data-category data-service data-src [data-title]>`.
 *   Nothing loads until `syncEmbeds` from `@consent-kit/storage` swaps in the
 *   iframe, once the category (and the service, the processor id) is accepted.
 *   CookieConsent v3 itself has no convention for embeds (it only manages
 *   `script[data-category]`), so `data-ck-embed` is consent-kit's own marker;
 *   `data-category`, `data-service` and `data-src` mean what they mean on a
 *   CookieConsent-managed script tag.
 * - No consent purposes: a normal `<iframe src>`.
 * - Several consent purposes: throws, like `consentScriptTag`.
 *
 * Throws when the id is unknown or not an iframe artefact, and when `options.src`
 * is not under the artefact's declared `src`.
 */
export function consentEmbed(registry: Registry, artefactId: string, options: ConsentEmbedOptions = {}): string {
  const artefact = registry.artefacts.find((a) => a.id === artefactId);
  if (!artefact) throw new Error(`consent-kit: no artefact with id "${artefactId}"`);
  if (artefact.kind !== 'iframe') {
    throw new Error(`consent-kit: artefact "${artefactId}" is a ${artefact.kind}, not an iframe`);
  }
  const src = options.src ?? artefact.src;
  if (!isUnder(src, artefact.src)) {
    throw new Error(`consent-kit: "${src}" is not under the declared src of iframe "${artefactId}" (${artefact.src})`);
  }

  const categories = consentCategoriesOf(artefact, consentPurposeIds(registry));
  const [category] = categories;
  const title = options.title !== undefined ? ` title="${escapeHtml(options.title)}"` : '';
  if (category === undefined) return `<iframe src="${escapeHtml(src)}"${title}></iframe>`;
  if (categories.length > 1) {
    throw new Error(
      `consent-kit: iframe "${artefactId}" is bound to several consent purposes (${categories.join(', ')}); ` +
        `an embed placeholder takes exactly one category. Bind the iframe to a single consent purpose.`,
    );
  }

  const attributes = ['data-ck-embed', `data-category="${escapeHtml(category)}"`];
  const service = consentServiceOf(artefact, categories);
  if (service !== undefined) attributes.push(`data-service="${escapeHtml(service)}"`);
  attributes.push(`data-src="${escapeHtml(src)}"`);
  if (options.title !== undefined) attributes.push(`data-title="${escapeHtml(options.title)}"`);
  return `<div ${attributes.join(' ')}>${options.placeholder ?? ''}</div>`;
}

/**
 * Same origin (or both site-relative) and a pathname under the declared one by whole
 * path segments (`pathCovers`). Both URLs are located by parsing, so a value that a
 * browser would read as another origin ("//host", "/\\host") is never "site-relative".
 */
function isUnder(url: string, declared: string): boolean {
  const a = locateUrl(url);
  const b = locateUrl(declared);
  if (a.where === 'site' && b.where === 'site') return pathCovers(b.pathname, a.pathname);
  if (a.where !== 'remote' || b.where !== 'remote') return false;
  return a.url.origin !== 'null' && a.url.origin === b.url.origin && pathCovers(b.url.pathname, a.url.pathname);
}
