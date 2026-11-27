import { withRequiredStatements } from '../testing/complete.ts';
import type { Registry } from '../types.ts';

/** A small valid registry: one consent purpose, one contract purpose, one of each artefact kind. */
export function baseRegistry(): Registry {
  return withRequiredStatements({
    version: 1,
    controller: { name: 'Example GmbH', contact: 'privacy@example.com', address: 'Hauptstr. 1, Berlin' },
    locales: ['en', 'de'],
    defaultLocale: 'en',
    purposes: [
      {
        id: 'analytics',
        version: 3,
        basis: 'consent',
        title: { en: 'Analytics', de: 'Statistik' },
        description: {
          en: 'We count page views to see which pages are read.',
          de: 'Wir zählen Seitenaufrufe, um zu sehen, welche Seiten gelesen werden.',
        },
        dataCategories: ['ip_address', 'usage_events'],
        retention: '90d',
        default: 'denied',
      },
      {
        id: 'contact',
        version: 1,
        basis: 'contract',
        title: { en: 'Contact requests', de: 'Kontaktanfragen' },
        description: {
          en: 'We answer the message you send us.',
          de: 'Wir beantworten Ihre Nachricht.',
        },
        dataCategories: ['email', 'message'],
        retention: '30d-after-closed',
      },
    ],
    processors: [
      { id: 'plausible', name: 'Plausible Insights OÜ', country: 'EE', privacyUrl: 'https://plausible.io/privacy' },
      { id: 'mailer', name: 'Mailer Inc', country: 'US', transferMechanism: 'dpf' },
    ],
    artefacts: [
      { id: 'plausible_script', kind: 'script', purposes: ['analytics'], processor: 'plausible', src: 'https://plausible.io/js/script.js' },
      { id: 'visit_cookie', kind: 'cookie', purposes: ['analytics'], processor: 'plausible', name: '_visit', duration: '30d', sameSite: 'Lax', secure: true },
      { id: 'draft_key', kind: 'storage', purposes: ['contact'], area: 'local', key: 'contact-draft' },
      { id: 'map_embed', kind: 'iframe', purposes: ['analytics'], processor: 'plausible', src: 'https://maps.example.org' },
      { id: 'open_pixel', kind: 'pixel', purposes: ['analytics'], processor: 'plausible', url: 'https://plausible.io/px.gif' },
      { id: 'mail_api', kind: 'endpoint', purposes: ['contact'], processor: 'mailer', url: 'https://api.mailer.example' },
    ],
    collectionPoints: [
      {
        id: 'contact_form',
        description: 'The contact form on /contact',
        fields: [
          { name: 'email', purpose: 'contact', required: true },
          { name: 'message', purpose: 'contact', required: true },
        ],
      },
    ],
  });
}

/** `baseRegistry()` after `edit` has changed it in place. */
export function edited(edit: (registry: Registry) => void): Registry {
  const registry = baseRegistry();
  edit(registry);
  return registry;
}
