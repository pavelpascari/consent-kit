/**
 * The site's only script. Bundled by src/build.ts into dist/assets/site.js.
 *
 * Everything consent-kit generates is imported from `#consent/*` (the CLI's
 * output directory). What is written by hand here is what an adopter writes:
 * starting CookieConsent with the generated config, and calling the two
 * consent-kit helpers when consent changes: `storage.clearUnconsented()`
 * (CookieConsent's own autoClear only knows cookies) and `syncEmbeds`.
 *
 * Consent receipts need nothing here: importing the generated config installs them, and
 * they follow CookieConsent's own events, so the `onChange` below does not replace them.
 */
import { cookieConsentAccepted, syncEmbeds } from '@consent-kit/storage';
import type * as CookieConsentApi from 'vanilla-cookieconsent';
import { cookieConsentConfig } from '#consent/cookieconsent.config.gen.ts';
import { createProjectStorage } from '#consent/storage.gen.ts';

// Loaded before this file as a plain script (dist/assets/cookieconsent.umd.js).
declare const CookieConsent: typeof CookieConsentApi;

type Theme = 'light' | 'dark';
const isTheme = (value: unknown): value is Theme => value === 'light' || value === 'dark';

const isAccepted = cookieConsentAccepted();
const storage = createProjectStorage<{ theme: Theme }>(isAccepted);

// --- theme: a first-party, essential localStorage key, written through the facade ---

function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  const toggle = document.getElementById('theme-toggle');
  if (toggle) toggle.textContent = theme === 'dark' ? 'Light theme' : 'Dark theme';
}

applyTheme(storage.local.get('theme', isTheme) ?? 'light');
document.getElementById('theme-toggle')?.addEventListener('click', () => {
  const next: Theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  storage.local.set('theme', next);
  applyTheme(next);
});

// --- embeds: the "allow" button inside a placeholder written by `consentEmbed` ---

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-embed-allow]') : null;
  const category = button?.closest<HTMLElement>('[data-ck-embed]')?.dataset.category;
  if (!category) return;
  // "Always allow": the same decision as ticking the category in the preferences modal.
  const accepted = CookieConsent.getUserPreferences().acceptedCategories;
  CookieConsent.acceptCategory([...new Set([...accepted, category])]);
});

// --- CookieConsent, with the generated config ---

void CookieConsent.run({
  ...cookieConsentConfig,
  onConsent: () => void syncEmbeds(isAccepted),
  onChange: ({ changedCategories }) => {
    // Withdrawal: remove every declared cookie and storage key that is no longer consented.
    storage.clearUnconsented();
    syncEmbeds(isAccepted);
    // A script that already ran cannot be unloaded: reload once something was withdrawn. Reload in
    // the next task: CookieConsent fires its cc:onChange event (which sends the consent receipt)
    // only after this callback returns, and a reload started first can lose that receipt.
    if (changedCategories.some((category) => !CookieConsent.acceptedCategory(category))) setTimeout(() => location.reload());
  },
});
