import type { PresetDefinition } from '@consent-kit/schema';

/** The day the cited pages were read. */
const CHECKED = '2026-11-27';

const IMPRINT = 'https://plausible.io/imprint';
const DATA_POLICY = 'https://plausible.io/data-policy';
const EVENTS_API = 'https://plausible.io/docs/events-api';
const PROXY_GUIDE = 'https://plausible.io/docs/proxy/guides/nginx';

/**
 * Plausible Analytics, cloud-hosted (plausible.io), loaded with the site's
 * personalised script.
 *
 * DRAFT. The facts marked `verified` were read on the cited pages of
 * plausible.io on the `checkedOn` date; nothing here has been observed in a
 * browser yet. The fixture has never run against the live service.
 *
 * Not covered: self-hosted Plausible (Community Edition) and the legacy
 * `script.js` snippet with `data-domain`. A site that proxies the script and
 * the event endpoint through its own domain overrides `src` and `url`; see
 * the README.
 */
export const plausible: PresetDefinition = {
  id: 'plausible',
  version: '1.0.0',
  status: 'draft',
  name: 'Plausible Analytics',
  summary: 'Plausible Analytics on plausible.io: one script and one event endpoint. Documented as setting no cookies and writing no browser storage.',
  docs: 'https://plausible.io/docs',
  parameters: {
    script: {
      description: "File name of your site's personalised script, from the snippet in your Plausible site settings",
      type: 'string',
      pattern: '^[A-Za-z0-9._-]+\\.js$',
      example: 'pa-XXXXX.js',
    },
  },
  purposes: {
    analytics: {
      description: 'aggregate visitor statistics',
      // No `expectedBasis`: the vendor documents that nothing is stored on the
      // device. Which lawful basis covers the processing of IP address and
      // User-Agent is for the project (and its counsel) to decide.
    },
  },
  processor: {
    declares: {
      id: 'plausible',
      name: 'Plausible Analytics',
      legalEntity: 'Plausible Insights OÜ',
      country: 'EE',
      dpaUrl: 'https://plausible.io/dpa',
      privacyUrl: 'https://plausible.io/privacy',
    },
    facts: {
      legalEntity: { source: IMPRINT, verified: true, checkedOn: CHECKED, note: 'Imprint: "Plausible Insights OÜ", Västriku tn 2, 50403 Tartu, Estonia, registration number 14709274.' },
      country: { source: IMPRINT, verified: true, checkedOn: CHECKED, note: 'Estonia (EU), so no transfer mechanism is declared. The privacy policy names Hetzner (Germany), Bunny (Slovenia) and UpCloud (Finland) as the only subprocessors that touch visitor data.' },
      dpaUrl: { source: 'https://plausible.io/dpa', verified: true, checkedOn: CHECKED, note: 'The page exists and is the DPA. It does not itself name the legal entity.' },
      privacyUrl: { source: 'https://plausible.io/privacy', verified: true, checkedOn: CHECKED },
    },
  },
  artefacts: [
    {
      declares: { id: 'plausible_script', kind: 'script', src: 'https://plausible.io/js/${script}', purposes: ['analytics'] },
      source: PROXY_GUIDE,
      verified: true,
      checkedOn: CHECKED,
      note: 'The guide gives "https://plausible.io/js/pa-XXXXX.js" as "the personalized location for your site\'s script". The exact form of the file name is not documented; the parameter accepts any .js file name.',
    },
    {
      declares: { id: 'plausible_event', kind: 'endpoint', url: 'https://plausible.io/api/event', purposes: ['analytics'] },
      source: EVENTS_API,
      verified: true,
      checkedOn: CHECKED,
      note: `"POST /api/event" (${EVENTS_API}); the proxy guide (${PROXY_GUIDE}) forwards the script's events to https://plausible.io/api/event. That the script posts nowhere else has not been observed.`,
    },
  ],
  statements: [
    {
      text: 'Sets no cookies and writes nothing to localStorage or the browser cache; the script only reads the plausible_ignore localStorage flag.',
      source: DATA_POLICY,
      verified: true,
      checkedOn: CHECKED,
      note: 'Quoted from the data policy: "It sets no cookies and writes nothing to local storage or the browser cache." The fixture is what will confirm it in a browser.',
    },
    {
      text: 'Unique visitors are counted with a daily hash of salt, website domain, IP address and User-Agent; the salt is rotated and deleted every 24 hours, and raw IP addresses and User-Agent strings are not stored.',
      source: DATA_POLICY,
      verified: true,
      checkedOn: CHECKED,
    },
  ],
  fixture: {
    with: { script: 'pa-XXXXX.js' },
    head: '<script src="https://plausible.io/js/${script}"></script><script>plausible.init({ captureOnLocalhost: true })</script>',
    expect: ['plausible_script', 'plausible_event'],
    lastRun: null,
    note:
      'NOT YET RUN. Needs the script file name of a real Plausible site in place of pa-XXXXX.js. ' +
      'The <head> markup is unverified: the snippet Plausible hands out was not visible on the documentation pages that were read; ' +
      'only the script URL form and the init option captureOnLocalhost (https://plausible.io/docs/script-update-guide) are documented. ' +
      'Replace it with the snippet from the site settings before the first live run.',
  },
};
