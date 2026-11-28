// Banner preview: NOT built yet. The consent-kit.com site never runs CookieConsent itself (it has no
// banner, and its CSP admits no banner script), so a preview has to run on the demo's own origin.
// The plan: the placeholder slot on /playground/ becomes an <iframe src={PREVIEW_URL}>, and every
// valid edit posts the generated configuration to it. The receiving page belongs to the demo app.
//
// The page's CSP already admits frames from the demo origin (artefact `demo-embed` in
// website/privacy.registry.yaml); postMessage needs nothing in connect-src.
import type { GeneratedCookieConsentConfig } from '@consent-kit/compiler';

export const PREVIEW_URL = 'https://demo.consent-kit.com/preview';
export const PREVIEW_ORIGIN = new URL(PREVIEW_URL).origin;

/** The message the preview page receives. Versioned so the two sides can change separately. */
export interface PreviewMessage {
  type: 'consent-kit:preview';
  version: 1;
  config: GeneratedCookieConsentConfig;
}

/**
 * Sends a configuration to the preview frame. Only to the demo origin: the target origin makes the
 * browser drop the message if the frame has navigated anywhere else.
 */
export function postPreviewConfig(frame: HTMLIFrameElement, config: GeneratedCookieConsentConfig): void {
  const message: PreviewMessage = { type: 'consent-kit:preview', version: 1, config };
  frame.contentWindow?.postMessage(message, PREVIEW_ORIGIN);
}
