import type { PresetDefinition } from '@consent-kit/schema';

/** The fake vendor's own "documentation": the files it serves, in this repository. */
const TAG = 'examples/static-site/vendor/analytics.js';
const SERVER = 'examples/static-site/src/server.ts';
const CHECKED = '2026-11-27';

/**
 * Acme Analytics does not exist. It is the fake vendor of `examples/static-site`,
 * and this preset is the reference for how a preset is written: every fact
 * below can be checked against the two source files, offline, and a test does.
 */
export const acmeAnalytics: PresetDefinition = {
  id: 'acme-analytics',
  version: '1.0.0',
  status: 'verified',
  synthetic: true,
  name: 'Acme Analytics',
  summary: 'The fake analytics vendor of examples/static-site: a tag that sets a visitor id cookie, keeps a localStorage key and sends a beacon.',
  docs: TAG,
  parameters: {
    origin: {
      description: 'Origin the fake vendor server listens on',
      type: 'origin',
      default: 'http://127.0.0.1:4174',
      example: 'http://127.0.0.1:4174',
    },
  },
  purposes: {
    analytics: {
      description: 'counting page views and returning visitors',
      expectedBasis: 'consent',
      basisReason: 'the tag stores a visitor id cookie and a localStorage key on the device',
    },
  },
  processor: {
    declares: { id: 'acme-analytics', name: 'Acme Analytics', role: 'processor', legalEntity: 'Acme Analytics GmbH', country: 'DE' },
    facts: {
      role: { source: SERVER, verified: true, checkedOn: CHECKED, note: 'Invented: the vendor is fictional.' },
      legalEntity: { source: SERVER, verified: true, checkedOn: CHECKED, note: 'Invented: the vendor is fictional.' },
      country: { source: SERVER, verified: true, checkedOn: CHECKED, note: 'Invented: the vendor is fictional.' },
    },
  },
  artefacts: [
    {
      declares: { id: 'acme_script', kind: 'script', src: '${origin}/analytics.js', purposes: ['analytics'] },
      source: SERVER,
      verified: true,
      checkedOn: CHECKED,
    },
    {
      declares: {
        id: 'acme_id',
        kind: 'cookie',
        name: '_acme_id',
        duration: '90d',
        sameSite: 'Lax',
        purposes: ['analytics'],
        description: {
          en: 'Random visitor id used to count returning visitors.',
          de: 'Zufällige Besucherkennung, mit der wiederkehrende Besucher gezählt werden.',
        },
      },
      source: TAG,
      verified: true,
      checkedOn: CHECKED,
    },
    {
      declares: {
        id: 'acme_last_page',
        kind: 'storage',
        area: 'local',
        key: 'acme_last_page',
        purposes: ['analytics'],
        description: {
          en: 'The last page you viewed, to measure navigation paths.',
          de: 'Die zuletzt aufgerufene Seite, um Navigationspfade zu messen.',
        },
      },
      source: TAG,
      verified: true,
      checkedOn: CHECKED,
    },
    {
      declares: { id: 'acme_collect', kind: 'endpoint', url: '${origin}/collect', purposes: ['analytics'] },
      source: TAG,
      verified: true,
      checkedOn: CHECKED,
    },
  ],
  fixture: {
    with: { origin: 'http://127.0.0.1:4174' },
    head: '<script src="${origin}/analytics.js"></script>',
    expect: ['acme_script', 'acme_id', 'acme_last_page', 'acme_collect'],
    // Runs offline in every test run (packages/audit/src/preset-fixture.browser.test.ts), so no date is kept here.
    lastRun: null,
    note: 'Synthetic: run against the fake vendor server of examples/static-site, never against a live vendor.',
  },
};
