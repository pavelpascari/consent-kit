import { withRequiredStatements } from '../../../schema/src/testing/complete.ts';
import type { Registry } from '@consent-kit/schema';

/** A small but complete registry covering every artefact kind and both consent and non-consent bases. */
export function fixtureRegistry(): Registry {
  return withRequiredStatements({
    version: 1,
    controller: { name: 'Example GmbH', contact: 'privacy@example.com' },
    locales: ['en', 'de'],
    defaultLocale: 'en',
    purposes: [
      {
        id: 'essential',
        version: 1,
        basis: 'contract',
        title: { en: 'Running the site', de: 'Betrieb der Website' },
        description: { en: 'Keeps you signed in.', de: 'Hält Sie angemeldet.' },
        dataCategories: ['session_id', 'ip_address'],
        retention: 'session',
      },
      {
        id: 'analytics',
        version: 2,
        basis: 'consent',
        title: { en: 'Analytics', de: 'Statistik' },
        description: { en: 'Counts visits.', de: 'Zählt Besuche.' },
        dataCategories: ['usage_events', 'ip_address'],
        retention: '365d',
        default: 'denied',
      },
      {
        id: 'marketing',
        version: 1,
        basis: 'consent',
        title: { en: 'Marketing', de: 'Marketing' },
        description: { en: 'Measures ad campaigns.', de: 'Misst Werbekampagnen.' },
        dataCategories: ['ad_clicks'],
        retention: '90d',
      },
    ],
    processors: [
      { id: 'plausible', name: 'Plausible Insights OÜ', country: 'EE' },
      { id: 'acme-ads', name: 'Acme <Ads> & Co', country: 'US', transferMechanism: 'dpf' },
    ],
    artefacts: [
      { id: 'plausible-script', kind: 'script', src: 'https://plausible.io/js/script.js', purposes: ['analytics'], processor: 'plausible' },
      { id: 'app-script', kind: 'script', src: '/js/app.js', purposes: ['essential'] },
      { id: 'session-cookie', kind: 'cookie', name: 'sid', duration: 'session', purposes: ['essential'] },
      {
        id: 'stats-cookie',
        kind: 'cookie',
        pattern: '^_stats_',
        duration: '365d',
        domain: '.example.com',
        purposes: ['analytics'],
        processor: 'plausible',
        description: { en: 'Tells visits apart.', de: 'Unterscheidet Besuche.' },
      },
      { id: 'ads-cookie', kind: 'cookie', name: '_ads', duration: '1d', purposes: ['marketing'], processor: 'acme-ads' },
      { id: 'shared-cookie', kind: 'cookie', name: '_shared', duration: '30d', purposes: ['marketing', 'analytics', 'essential'], processor: 'acme-ads' },
      { id: 'theme-key', kind: 'storage', area: 'local', key: 'theme', purposes: ['essential'] },
      { id: 'stats-cache', kind: 'storage', area: 'session', pattern: '^stats:', purposes: ['analytics'], processor: 'plausible' },
      { id: 'offline-db', kind: 'storage', area: 'indexeddb', key: 'offline', purposes: ['essential'] },
      { id: 'map-embed', kind: 'iframe', src: 'https://maps.example.org/embed/v1', purposes: ['marketing'], processor: 'acme-ads' },
      { id: 'ads-pixel', kind: 'pixel', url: 'https://px.acme-ads.example/p.gif', purposes: ['marketing'], processor: 'acme-ads' },
      { id: 'stats-endpoint', kind: 'endpoint', url: 'https://plausible.io/api/event', purposes: ['analytics'], processor: 'plausible' },
      { id: 'api', kind: 'endpoint', url: '/api', purposes: ['essential'] },
    ],
    collectionPoints: [
      {
        id: 'contact-form',
        fields: [
          { name: 'email', purpose: 'essential', required: true },
          { name: 'display_name', purpose: 'marketing' },
        ],
      },
    ],
  });
}
