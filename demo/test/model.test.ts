// Unit tests of the inspector's judgement (src/app/model.ts). `npm test`.
// The browser behaviour itself is tested by `npm run audit`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cookieNames,
  describeConsent,
  describeGuard,
  describeRequest,
  describeStored,
  describeViolation,
  matchUrl,
  pathCovers,
  summarizeGuide,
  type Line,
  type Manifest,
} from '../src/app/model.ts';

const VENDOR = 'https://vendor.consent-kit.com';
const PAGE = 'https://demo.consent-kit.com';

// The shape `consent-kit build` writes to guard-manifest.json for privacy.registry.yaml.
const manifest: Manifest = {
  cookies: [
    { id: 'cc_cookie', name: 'cc_cookie', categories: [] },
    { id: 'stats_id', name: '_stats_id', categories: ['analytics'], service: 'acme-stats' },
  ],
  localStorage: [
    { id: 'stats_last_recipe', name: 'stats_last_recipe', categories: ['analytics'], service: 'acme-stats' },
    { id: 'theme', name: 'theme', categories: [] },
  ],
  sessionStorage: [],
  scripts: [{ id: 'stats_script', name: `${VENDOR}/stats.js`, categories: ['analytics'], service: 'acme-stats' }],
  iframes: [{ id: 'video_player', name: `${VENDOR}/player`, categories: ['media'], service: 'acme-video' }],
  endpoints: [{ id: 'stats_beacon', name: `${VENDOR}/collect`, categories: ['analytics'], service: 'acme-stats' }],
};
const titles = { analytics: 'Recipe statistics', media: 'Embedded cooking video' };
const none = () => false;
const all = () => true;

test('pathCovers matches whole path segments only', () => {
  assert.equal(pathCovers('/collect', '/collect'), true);
  assert.equal(pathCovers('/collect', '/collect/x'), true);
  assert.equal(pathCovers('/collect', '/collector'), false);
  assert.equal(pathCovers('/', '/anything'), true);
});

test('matchUrl needs the same origin', () => {
  assert.equal(matchUrl(manifest.endpoints, new URL(`${VENDOR}/collect`))?.id, 'stats_beacon');
  assert.equal(matchUrl(manifest.endpoints, new URL('https://vendor.consent-kit.com.evil.example/collect')), undefined);
  assert.equal(matchUrl(manifest.endpoints, new URL(`${VENDOR}/collector`)), undefined);
});

test('a request to the page itself is not a third-party line', () => {
  assert.equal(describeRequest({ name: `${PAGE}/assets/demo.js`, initiatorType: 'script' }, manifest, all, PAGE), null);
});

test('a declared request with consent is allowed and names its artefact', () => {
  const line = describeRequest({ name: `${VENDOR}/collect`, initiatorType: 'beacon' }, manifest, all, PAGE, titles);
  assert.equal(line?.tone, 'ok');
  assert.equal(line?.artefact, 'stats_beacon');
  assert.match(line?.detail ?? '', /Recipe statistics/);
});

test('a declared request without consent is flagged', () => {
  const line = describeRequest({ name: `${VENDOR}/player?x=1`, initiatorType: 'iframe' }, manifest, none, PAGE, titles);
  assert.equal(line?.tone, 'problem');
  assert.equal(line?.verdict, 'No consent');
  assert.equal(line?.artefact, 'video_player');
  assert.equal(line?.finding, 'unconsented');
});

test('an undeclared request is flagged without an artefact', () => {
  const line = describeRequest({ name: 'https://tracker.example/collect.js', initiatorType: 'script' }, manifest, all, PAGE);
  assert.equal(line?.tone, 'problem');
  assert.equal(line?.verdict, 'Undeclared');
  assert.equal(line?.artefact, undefined);
  assert.equal(line?.finding, 'undeclared');
  assert.equal(line?.host, 'tracker.example');
});

test('stored cookies and keys are judged by declaration and consent', () => {
  assert.equal(describeStored('cookie', 'cc_cookie', manifest, none).tone, 'ok');
  assert.equal(describeStored('localStorage', 'theme', manifest, none).detail, 'Essential: needs no consent.');
  assert.equal(describeStored('cookie', '_stats_id', manifest, none).tone, 'problem');
  assert.equal(describeStored('cookie', '_stats_id', manifest, all).tone, 'ok');
  const unknown = describeStored('localStorage', 'visits', manifest, all);
  assert.equal(unknown.verdict, 'Undeclared');
});

test('guard observations: blocked, recorded, allowed, and noise left out', () => {
  const base = { missing: [] as string[], artefact: null };
  const blocked = describeGuard({ ...base, kind: 'cookie', key: '_stats_id', artefact: 'stats_id', reason: 'unconsented', outcome: 'blocked', missing: ['analytics'] }, manifest, titles);
  assert.equal(blocked?.tone, 'problem');
  assert.equal(blocked?.finding, 'unconsented');
  assert.equal(blocked?.artefact, 'stats_id');
  assert.match(blocked?.detail ?? '', /“Recipe statistics” is not accepted/);

  const recorded = describeGuard({ ...base, kind: 'script', key: 'https://tracker.example/collect.js', reason: 'undeclared', outcome: 'allowed' }, manifest);
  // Let through in record mode, but undeclared all the same: a real problem.
  assert.equal(recorded?.tone, 'problem');
  assert.equal(recorded?.verdict, 'Recorded');
  assert.equal(recorded?.finding, 'undeclared');
  assert.equal(recorded?.host, 'tracker.example');
  assert.equal(recorded?.subject, 'Script tracker.example/collect.js');

  const allowed = describeGuard({ ...base, kind: 'script', key: `${VENDOR}/stats.js`, artefact: 'stats_script', reason: 'ok', outcome: 'allowed' }, manifest, titles);
  assert.equal(allowed?.tone, 'ok');

  assert.equal(describeGuard({ ...base, kind: 'cookie', key: 'cc_cookie', artefact: 'cc_cookie', reason: 'ok', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'script', key: `${PAGE}/assets/demo.js`, reason: 'first-party', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'cookie', key: '_stats_id', reason: 'deletion', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'network', key: VENDOR, reason: 'observed', outcome: 'allowed' }, manifest), null);
});

test('a policy violation is an undeclared problem', () => {
  const line = describeViolation({ blockedURI: 'https://tracker.example/collect.js', effectiveDirective: 'script-src-elem' });
  assert.equal(line.tone, 'problem');
  assert.equal(line.finding, 'undeclared');
  assert.equal(line.host, 'tracker.example');
  assert.equal(line.subject, 'Script tracker.example/collect.js');
});

test('consent lines: no decision and a rejection are neutral, never red', () => {
  const categories = [
    { id: 'necessary', title: 'Strictly necessary', readOnly: true },
    { id: 'analytics', title: 'Recipe statistics', readOnly: false },
  ];
  const pick = (lines: Line[]) => lines.map(({ verdict, tone }) => [verdict, tone]);
  assert.deepEqual(pick(describeConsent(categories, false, none)), [['Always on', 'ok'], ['No decision yet', 'pending']]);
  assert.deepEqual(pick(describeConsent(categories, true, none)), [['Always on', 'ok'], ['Off — you said no', 'off']]);
  assert.deepEqual(pick(describeConsent(categories, true, all)), [['Always on', 'ok'], ['Allowed', 'ok']]);
});

test('cookieNames reads names only, sorted and unique', () => {
  assert.deepEqual(cookieNames('b=1; a=2; b=3'), ['a', 'b']);
  assert.deepEqual(cookieNames(''), []);
});

// --- the guided path -----------------------------------------------------------------------

const DEV_VENDOR = 'http://127.0.0.1:8788';
const services = { 'acme-stats': 'Acme Stats', 'acme-video': 'Acme Video' };
const only = (...ids: string[]) => (category: string) => ids.includes(category);
const guide = (decided: boolean, isAccepted: (category: string) => boolean, lines: Line[]) =>
  summarizeGuide({ decided, isAccepted, category: 'analytics', lines, manifest, titles, services });

test('guide, on load: no decision, step 1 is next, neutral result naming the vendor', () => {
  const summary = guide(false, none, [describeStored('localStorage', 'theme', manifest, none)]);
  assert.deepEqual(summary.steps, { reject: 'current', allow: 'todo', mistake: 'todo' });
  assert.equal(summary.tone, 'pending');
  assert.match(summary.text, /No decision yet/);
  assert.match(summary.text, /vendor\.consent-kit\.com/);
});

test('guide, step 1: optional features off, nothing sent to the vendor', () => {
  const summary = guide(true, none, [describeStored('cookie', 'cc_cookie', manifest, none)]);
  assert.deepEqual(summary.steps, { reject: 'done', allow: 'current', mistake: 'todo' });
  assert.equal(summary.tone, 'off');
  assert.equal(summary.text, 'Optional features stay off. Nothing was sent to vendor.consent-kit.com.');
});

test('guide, step 2: the declared Acme Stats artefacts, each matched to the registry', () => {
  const isAccepted = only('analytics');
  const lines = [
    describeRequest({ name: `${VENDOR}/stats.js`, initiatorType: 'script' }, manifest, isAccepted, PAGE, titles),
    describeRequest({ name: `${VENDOR}/collect`, initiatorType: 'beacon' }, manifest, isAccepted, PAGE, titles),
    describeStored('cookie', '_stats_id', manifest, isAccepted, titles),
    describeStored('cookie', 'cc_cookie', manifest, isAccepted, titles),
  ].filter((line): line is Line => line !== null);
  const summary = guide(true, isAccepted, lines);
  assert.deepEqual(summary.steps, { reject: 'done', allow: 'done', mistake: 'current' });
  assert.equal(summary.tone, 'ok');
  assert.equal(summary.text, '“Recipe statistics” allowed: the declared Acme Stats script, cookie and beacon appeared, each matched to its registry entry.');
});

test('guide, step 2 before anything loaded says so', () => {
  const summary = guide(true, only('analytics'), []);
  assert.equal(summary.tone, 'ok');
  assert.equal(summary.text, '“Recipe statistics” allowed. Nothing has loaded yet.');
});

test('guide, step 3: the undeclared host is named, as an audit finding', () => {
  const isAccepted = only('analytics');
  const lines = [
    describeStored('cookie', '_stats_id', manifest, isAccepted, titles),
    describeViolation({ blockedURI: 'https://tracker.example/collect.js', effectiveDirective: 'script-src-elem' }),
    describeGuard({ kind: 'script', key: 'https://tracker.example/collect.js', artefact: null, reason: 'undeclared', outcome: 'allowed', missing: [] }, manifest),
  ].filter((line): line is Line => line !== null);
  const summary = guide(true, isAccepted, lines);
  assert.deepEqual(summary.steps, { reject: 'done', allow: 'done', mistake: 'done' });
  assert.equal(summary.tone, 'problem');
  assert.match(summary.text, /^The guard caught a request to tracker\.example, which the registry doesn't declare\./);
  assert.match(summary.text, /consent-kit flags in an audit/);
});

test('guide: something against the visitor\'s choice is a problem even when all is declared', () => {
  const summary = guide(true, none, [describeStored('cookie', '_stats_id', manifest, none, titles)]);
  assert.equal(summary.tone, 'problem');
  assert.match(summary.text, /Against your choice: Cookie _stats_id/);
  assert.equal(summary.steps.allow, 'current');
});

test('guide: the vendor host follows the manifest (local development)', () => {
  const dev: Manifest = { ...manifest, scripts: [{ id: 'stats_script', name: `${DEV_VENDOR}/stats.js`, categories: ['analytics'] }], iframes: [], endpoints: [] };
  const summary = summarizeGuide({ decided: true, isAccepted: none, category: 'analytics', lines: [], manifest: dev });
  assert.equal(summary.text, 'Optional features stay off. Nothing was sent to 127.0.0.1:8788.');
});
