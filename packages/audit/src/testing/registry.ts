import { withRequiredStatements } from '../../../schema/src/testing/complete.ts';
import type { Artefact, Registry } from '@consent-kit/schema';

const text = (en: string) => ({ en });

/** A small registry for the pure tests: one essential purpose, two consent purposes, artefacts of every matching flavour. */
export function testRegistry(extra: Artefact[] = []): Registry {
  return withRequiredStatements({
    version: 1,
    controller: { name: 'Test', contact: 'privacy@test.example' },
    locales: ['en'],
    defaultLocale: 'en',
    purposes: [
      { id: 'essential', version: 1, basis: 'legitimate_interest', title: text('Essential'), description: text('Keeps the site working.'), dataCategories: [], retention: '182d' },
      { id: 'analytics', version: 1, basis: 'consent', title: text('Statistics'), description: text('Counts page views.'), dataCategories: [], retention: '90d' },
      { id: 'media', version: 1, basis: 'consent', title: text('Video'), description: text('Loads the video player.'), dataCategories: [], retention: 'session' },
    ],
    processors: [{ id: 'acme', name: 'Acme', country: 'DE' }],
    artefacts: [
      { id: 'cc_cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', sameSite: 'Lax', purposes: ['essential'] },
      { id: 'theme', kind: 'storage', area: 'local', key: 'theme', purposes: ['essential'] },
      { id: 'site_scripts', kind: 'script', src: '/assets/', purposes: ['essential'] },
      { id: 'acme_script', kind: 'script', src: 'https://cdn.acme.example/tag.js', processor: 'acme', purposes: ['analytics'] },
      { id: 'acme_id', kind: 'cookie', name: '_acme_id', duration: '90d', sameSite: 'Lax', processor: 'acme', purposes: ['analytics'] },
      { id: 'acme_sessions', kind: 'cookie', pattern: '^_acme_s_', duration: 'session', processor: 'acme', purposes: ['analytics'] },
      { id: 'acme_collect', kind: 'endpoint', url: 'https://collect.acme.example/v1', processor: 'acme', purposes: ['analytics'] },
      { id: 'acme_embed', kind: 'iframe', src: 'https://player.acme.example/embed', processor: 'acme', purposes: ['media'] },
      { id: 'both', kind: 'storage', area: 'session', key: 'needs_both', processor: 'acme', purposes: ['analytics', 'media'] },
      ...extra,
    ],
    collectionPoints: [],
  });
}

export const SITE = 'https://site.example';
