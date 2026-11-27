import type { IsAccepted } from './types.ts';

/** Marks a placeholder written by `consentEmbed` (@consent-kit/compiler). Its value is `"loaded"` while the iframe is in. */
const EMBED = 'data-ck-embed';
/** The iframe this helper inserted. */
const FRAME = 'data-ck-embed-frame';
/** Placeholder content this helper hid, so only that is shown again. */
const HIDDEN = 'data-ck-embed-hidden';

/**
 * Brings every embed placeholder in `root` in line with the current consent.
 * A placeholder is `<div data-ck-embed data-category data-src [data-service] [data-title]>`,
 * as written by `consentEmbed`:
 *
 *  - category (and service, when named) accepted: an `<iframe src title>` is
 *    appended, the placeholder's own content is hidden, and the placeholder gets
 *    `data-ck-embed="loaded"` (a hook for CSS);
 *  - not accepted: the iframe is removed and the content shown again.
 *
 * Idempotent, so call it from CookieConsent's `onConsent` and `onChange`.
 * Fails closed: a placeholder without category or src, or an `isAccepted` that
 * throws, loads nothing. Returns how many embeds were loaded and unloaded.
 */
export function syncEmbeds(isAccepted: IsAccepted, root?: ParentNode): { loaded: number; unloaded: number } {
  const result = { loaded: 0, unloaded: 0 };
  const scope = root ?? (globalThis as { document?: Document }).document;
  if (!scope) return result;

  for (const slot of scope.querySelectorAll<HTMLElement>(`[${EMBED}]`)) {
    const category = slot.getAttribute('data-category');
    const service = slot.getAttribute('data-service');
    const src = slot.getAttribute('data-src');
    let accepted = false;
    try {
      accepted = !!category && !!src && isAccepted(category) === true && (service === null || isAccepted(category, service) === true);
    } catch {
      accepted = false;
    }

    const frame = slot.querySelector(`:scope > iframe[${FRAME}]`);
    if (accepted && !frame) {
      for (const child of slot.children) {
        if (child instanceof HTMLElement && !child.hidden) {
          child.hidden = true;
          child.setAttribute(HIDDEN, '');
        }
      }
      const iframe = slot.ownerDocument.createElement('iframe');
      iframe.setAttribute(FRAME, '');
      const title = slot.getAttribute('data-title');
      if (title !== null) iframe.title = title;
      iframe.src = src as string;
      slot.append(iframe);
      slot.setAttribute(EMBED, 'loaded');
      result.loaded += 1;
    } else if (!accepted && frame) {
      frame.remove();
      for (const child of slot.querySelectorAll<HTMLElement>(`:scope > [${HIDDEN}]`)) {
        child.hidden = false;
        child.removeAttribute(HIDDEN);
      }
      slot.setAttribute(EMBED, '');
      result.unloaded += 1;
    }
  }
  return result;
}
