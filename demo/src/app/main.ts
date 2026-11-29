/**
 * The demo's only script, bundled by scripts/build.mjs into dist/assets/demo.js.
 *
 * What is written by hand here is what an adopter of consent-kit writes: starting
 * CookieConsent with the generated config, the storage facade for the app's own key,
 * and the two helpers to call when consent changes (`storage.clearUnconsented()` and
 * `syncEmbeds`). The rest is the fake app and the inspector.
 */
import * as CookieConsent from 'vanilla-cookieconsent';
import { cookieConsentAccepted, syncEmbeds } from '@consent-kit/storage';
import { cookieConsentConfig } from '../consent.gen/cookieconsent.config.gen.ts';
import { createProjectStorage } from '../consent.gen/storage.gen.ts';
import manifest from '../consent.gen/guard-manifest.json';
import { startGuide } from './guide.ts';
import { startInspector } from './inspector.ts';
import { cookieNames, MISTAKE_SCRIPT_URL, type Manifest } from './model.ts';

type Theme = 'light' | 'dark';
const isTheme = (value: unknown): value is Theme => value === 'light' || value === 'dark';

const isAccepted = cookieConsentAccepted();
const storage = createProjectStorage<{ theme: Theme }>(isAccepted);

// --- theme: the app's one essential key, written through the facade -------------------

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  // CookieConsent's own dark palette.
  root.classList.toggle('cc--darkmode', theme === 'dark');
  const toggle = document.getElementById('theme-toggle');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(theme === 'dark'));
    toggle.textContent = theme === 'dark' ? 'Light theme' : 'Dark theme';
  }
}

const systemTheme: Theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
applyTheme(storage.local.get('theme', isTheme) ?? systemTheme);
document.getElementById('theme-toggle')?.addEventListener('click', () => {
  const next: Theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  storage.local.set('theme', next);
  applyTheme(next);
});

// --- recipes: the fake app -------------------------------------------------------------

const RECIPES: Record<string, { name: string; text: string }> = {
  shakshuka: { name: 'Shakshuka', text: '25 min, one pan' },
  'miso-soup': { name: 'Miso soup', text: '10 min, no cooking skills' },
  'lemon-tart': { name: 'Lemon tart', text: '1 h, mostly waiting' },
};

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-recipe]')) {
  button.addEventListener('click', () => {
    const id = button.dataset.recipe ?? '';
    const recipe = RECIPES[id];
    if (recipe === undefined) return;
    for (const other of document.querySelectorAll('[data-recipe]')) other.setAttribute('aria-pressed', String(other === button));
    const name = document.getElementById('recipe-name');
    const text = document.getElementById('recipe-text');
    if (name) name.textContent = recipe.name;
    if (text) text.textContent = recipe.text;
    // Whoever listens may count it. Only Acme Stats does, and only once it was allowed to load.
    document.dispatchEvent(new CustomEvent('notebook:recipe-open', { detail: { id } }));
  });
}

// --- the embed: "allow" inside the placeholder that consentEmbed wrote -------------------

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-embed-allow]') : null;
  const category = button?.closest<HTMLElement>('[data-ck-embed]')?.dataset.category;
  if (!category) return;
  // The same decision as ticking the category in the preferences.
  const accepted = CookieConsent.getUserPreferences().acceptedCategories;
  CookieConsent.acceptCategory([...new Set([...accepted, category])]);
});

// --- demo controls ---------------------------------------------------------------------

function resetDemo(): void {
  // Forget everything this origin holds, then start over as a first-time visitor.
  CookieConsent.reset(true);
  for (const name of cookieNames(document.cookie)) document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    // storage unavailable
  }
  location.reload();
}

document.getElementById('reset-demo')?.addEventListener('click', resetDemo);

function misbehave(): void {
  // Deliberately what an app must not do: a careless SDK that bypasses the storage facade
  // and the banner. The guard checks these writes against the registry and the consent;
  // the policy refuses the script host, which the registry does not declare.
  document.cookie = '_stats_id=written-without-asking; Path=/; Max-Age=60; SameSite=Lax';
  try {
    window.localStorage.setItem('stats_last_recipe', 'written-without-asking');
  } catch {
    // storage unavailable
  }
  const script = document.createElement('script');
  script.src = MISTAKE_SCRIPT_URL;
  document.head.append(script);
}

/** Step 2 of the guided path allows this category: Acme Stats. */
const GUIDE_CATEGORY = 'analytics';

/** A decision made from the guided path, as the banner's buttons make it. */
function decide(categories: string[]): void {
  CookieConsent.acceptCategory(categories);
  CookieConsent.hide();
  CookieConsent.hidePreferences();
}

// --- CookieConsent, with the generated config ------------------------------------------

const config = cookieConsentConfig;
void CookieConsent.run({
  ...config,
  guiOptions: {
    ...config.guiOptions,
    // A compact box in the bottom left corner, buttons side by side: it covers part of the app
    // and leaves the steps, the result and the inspector in view. The generated config keeps
    // equalWeightButtons, so rejecting stays exactly as prominent as accepting.
    consentModal: { ...config.guiOptions?.consentModal, layout: 'box inline', position: 'bottom left' },
  },
  onConsent: () => void syncEmbeds(isAccepted),
  onChange: ({ changedCategories }) => {
    // Withdrawal: remove every declared cookie and key that is no longer consented.
    storage.clearUnconsented();
    syncEmbeds(isAccepted);
    // A script that already ran cannot be unloaded: reload once something was withdrawn. Reload in
    // the next task: CookieConsent fires its cc:onChange event (which sends the consent receipt)
    // only after this callback returns, and a reload started first can lose that receipt.
    if (changedCategories.some((category) => !CookieConsent.acceptedCategory(category))) setTimeout(() => location.reload());
  },
});

// --- the inspector ---------------------------------------------------------------------

const sections = config.language.translations.en;
const sectionTitles = new Map<string, string>();
if (typeof sections === 'object' && 'preferencesModal' in sections) {
  for (const section of sections.preferencesModal.sections ?? []) {
    if (section.linkedCategory && section.title) sectionTitles.set(section.linkedCategory, section.title);
  }
}

const categories = Object.entries(config.categories).map(([id, category]) => ({
  id,
  title: sectionTitles.get(id) ?? id,
  readOnly: category.readOnly === true,
}));
const serviceNames: Record<string, string> = {};
for (const category of Object.values(config.categories)) {
  for (const [id, service] of Object.entries(category.services ?? {})) serviceNames[id] = service.label ?? id;
}
const isCategoryAccepted = (category: string): boolean => CookieConsent.acceptedCategory(category);
const decided = (): boolean => CookieConsent.validConsent();

const updateGuide = startGuide({
  manifest: manifest as Manifest,
  category: GUIDE_CATEGORY,
  isAccepted: isCategoryAccepted,
  decided,
  titles: Object.fromEntries(categories.map(({ id, title }) => [id, title])),
  services: serviceNames,
  actions: {
    // Only what is always on: the same as "Reject all".
    reject: () => decide([]),
    allow: () => {
      const accepted = decided() ? CookieConsent.getUserPreferences().acceptedCategories : [];
      decide([...new Set([...accepted, GUIDE_CATEGORY])]);
    },
    mistake: misbehave,
  },
});

startInspector({
  manifest: manifest as Manifest,
  categories,
  isAccepted: isCategoryAccepted,
  decided,
  onRender: updateGuide,
});
