/**
 * Built-in banner and preferences-modal strings. EN and DE only; other registry
 * locales fall back to their base language ("de-AT" → "de") and then to English.
 * These are drafts pending the legal review of the phrase library (spec section 8).
 */
export interface UiStrings {
  consentModal: {
    title: string;
    description: string;
    acceptAllBtn: string;
    acceptNecessaryBtn: string;
    showPreferencesBtn: string;
  };
  preferencesModal: {
    title: string;
    acceptAllBtn: string;
    acceptNecessaryBtn: string;
    savePreferencesBtn: string;
    closeIconLabel: string;
    serviceCounterLabel: string;
  };
  necessary: { title: string; description: string };
  table: { name: string; provider: string; duration: string; purpose: string };
  duration: { session: string; persistent: string; day: string; days: string };
  /** Purpose text for CookieConsent's own consent cookie. */
  consentCookiePurpose: string;
}

const en: UiStrings = {
  consentModal: {
    title: 'Your privacy choices',
    description:
      'We only use optional cookies and similar technologies if you agree. You can change your choice at any time.',
    acceptAllBtn: 'Accept all',
    acceptNecessaryBtn: 'Reject all',
    showPreferencesBtn: 'Manage preferences',
  },
  preferencesModal: {
    title: 'Privacy preferences',
    acceptAllBtn: 'Accept all',
    acceptNecessaryBtn: 'Reject all',
    savePreferencesBtn: 'Save my choices',
    closeIconLabel: 'Close',
    serviceCounterLabel: 'Service|Services',
  },
  necessary: {
    title: 'Strictly necessary',
    description: 'Needed for the site to work. These are always on and do not require consent.',
  },
  table: { name: 'Name', provider: 'Provider', duration: 'Duration', purpose: 'Purpose' },
  duration: { session: 'Session', persistent: 'Until deleted', day: 'day', days: 'days' },
  consentCookiePurpose: 'Stores your privacy choices.',
};

const de: UiStrings = {
  consentModal: {
    title: 'Ihre Datenschutz-Einstellungen',
    description:
      'Optionale Cookies und ähnliche Technologien verwenden wir nur mit Ihrer Einwilligung. Sie können Ihre Auswahl jederzeit ändern.',
    acceptAllBtn: 'Alle akzeptieren',
    acceptNecessaryBtn: 'Alle ablehnen',
    showPreferencesBtn: 'Einstellungen verwalten',
  },
  preferencesModal: {
    title: 'Datenschutz-Einstellungen',
    acceptAllBtn: 'Alle akzeptieren',
    acceptNecessaryBtn: 'Alle ablehnen',
    savePreferencesBtn: 'Auswahl speichern',
    closeIconLabel: 'Schließen',
    serviceCounterLabel: 'Dienst|Dienste',
  },
  necessary: {
    title: 'Unbedingt erforderlich',
    description:
      'Für den Betrieb der Website notwendig. Diese sind immer aktiv und erfordern keine Einwilligung.',
  },
  table: { name: 'Name', provider: 'Anbieter', duration: 'Dauer', purpose: 'Zweck' },
  duration: { session: 'Sitzung', persistent: 'Bis zur Löschung', day: 'Tag', days: 'Tage' },
  consentCookiePurpose: 'Speichert Ihre Datenschutz-Einstellungen.',
};

export const UI_STRINGS: Readonly<Record<'en' | 'de', UiStrings>> = { en, de };

export function uiStringsFor(locale: string): UiStrings {
  const base = locale.toLowerCase().split(/[-_]/)[0];
  return base === 'de' ? de : en;
}
