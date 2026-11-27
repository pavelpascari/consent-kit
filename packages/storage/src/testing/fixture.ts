import { withRequiredStatements } from '../../../schema/src/testing/complete.ts';
import type { Registry } from '@consent-kit/schema';

/** A registry exercising every branch of the facade: bases, patterns, third parties, HttpOnly, each storage area. */
export function fixtureRegistry(): Registry {
  const text = { en: 'x' };
  return withRequiredStatements({
    version: 1,
    controller: { name: 'Example GmbH', contact: 'privacy@example.com' },
    locales: ['en'],
    defaultLocale: 'en',
    purposes: [
      { id: 'essential', version: 1, basis: 'contract', title: text, description: text, dataCategories: ['session_id'], retention: 'session' },
      { id: 'analytics', version: 1, basis: 'consent', title: text, description: text, dataCategories: ['usage_events'], retention: '365d' },
      { id: 'marketing', version: 1, basis: 'consent', title: text, description: text, dataCategories: ['ad_clicks'], retention: '90d' },
    ],
    processors: [
      { id: 'plausible', name: 'Plausible', country: 'EE' },
      { id: 'own-stats', name: 'Our stats service', country: 'DE', firstParty: true },
    ],
    artefacts: [
      { id: 'app-script', kind: 'script', src: '/js/app.js', purposes: ['essential'] },
      { id: 'session-cookie', kind: 'cookie', name: 'sid', duration: 'session', httpOnly: true, purposes: ['essential'] },
      { id: 'prefs-cookie', kind: 'cookie', name: 'prefs', duration: '30d', sameSite: 'Lax', secure: true, purposes: ['essential'] },
      { id: 'visit-cookie', kind: 'cookie', name: 'visit', duration: '365d', domain: '.example.com', purposes: ['analytics'], processor: 'own-stats' },
      { id: 'stats-cookie', kind: 'cookie', pattern: '^_stats_', duration: '1d', purposes: ['analytics'], processor: 'plausible' },
      { id: 'ads-cookie', kind: 'cookie', name: '_ads', duration: '7d', purposes: ['marketing', 'analytics', 'essential'], processor: 'plausible' },
      { id: 'theme-key', kind: 'storage', area: 'local', key: 'theme', purposes: ['essential'] },
      { id: 'draft-keys', kind: 'storage', area: 'local', pattern: '^draft:[0-9]+$', purposes: ['essential'] },
      { id: 'funnel-key', kind: 'storage', area: 'session', key: 'funnel', purposes: ['analytics'] },
      { id: 'stats-cache', kind: 'storage', area: 'session', pattern: '^stats:', purposes: ['analytics'], processor: 'plausible' },
      { id: 'offline-db', kind: 'storage', area: 'indexeddb', key: 'offline', purposes: ['essential'] },
      { id: 'stats-db', kind: 'storage', area: 'indexeddb', key: 'stats', purposes: ['analytics'] },
    ],
    collectionPoints: [],
  });
}
