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
import { startInspector } from './inspector.ts';
import { cookieNames, type Manifest } from './model.ts';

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
  shakshuka: { name: 'Shakshuka', text: 'Eggs poached in a spiced tomato and pepper sauce. 25 minutes, one pan.' },
  'miso-soup': { name: 'Miso soup', text: 'Dashi, white miso, silken tofu and spring onion. Ready in 10 minutes.' },
  'lemon-tart': { name: 'Lemon tart', text: 'Sweet pastry, a sharp lemon curd, an hour in the fridge. Worth it.' },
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

document.getElementById('reset-demo')?.addEventListener('click', () => {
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
});

document.getElementById('misbehave')?.addEventListener('click', () => {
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
  script.src = 'https://tracker.example/collect.js';
  document.head.append(script);
  const hint = document.getElementById('misbehave-hint');
  if (hint) hint.textContent = 'Done. Each attempt has a line above: allowed only if the registry declares it and you agreed to it.';
});

// --- CookieConsent, with the generated config ------------------------------------------

const config = cookieConsentConfig;
void CookieConsent.run({
  ...config,
  guiOptions: {
    ...config.guiOptions,
    // Bottom left, so the banner covers the app and leaves the inspector in view.
    consentModal: { ...config.guiOptions?.consentModal, position: 'bottom left' },
  },
  onConsent: () => void syncEmbeds(isAccepted),
  onChange: ({ changedCategories }) => {
    // Withdrawal: remove every declared cookie and key that is no longer consented.
    storage.clearUnconsented();
    syncEmbeds(isAccepted);
    // A script that already ran cannot be unloaded: reload once something was withdrawn.
    if (changedCategories.some((category) => !CookieConsent.acceptedCategory(category))) location.reload();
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

startInspector({
  manifest: manifest as Manifest,
  categories: Object.entries(config.categories).map(([id, category]) => ({
    id,
    title: sectionTitles.get(id) ?? id,
    readOnly: category.readOnly === true,
  })),
  isAccepted: (category) => CookieConsent.acceptedCategory(category),
  decided: () => CookieConsent.validConsent(),
});
