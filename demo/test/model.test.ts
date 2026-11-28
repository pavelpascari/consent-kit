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
  type Manifest,
} from '../src/app/model.ts';

const VENDOR = 'https://vendor.consent-kit.com';
const PAGE = 'https://demo.consent-kit.com';

// The shape `consent-kit build` writes to guard-manifest.json for privacy.registry.yaml.
const manifest: Manifest = {
  cookies: [
    { id: 'cc_cookie', name: 'cc_cookie', categories: [] },
    { id: 'stats_id', name: '_stats_id', categories: ['analytics'] },
  ],
  localStorage: [
    { id: 'stats_last_recipe', name: 'stats_last_recipe', categories: ['analytics'] },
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
  assert.equal(line?.tone, 'blocked');
  assert.equal(line?.verdict, 'No consent');
  assert.equal(line?.artefact, 'video_player');
});

test('an undeclared request is flagged without an artefact', () => {
  const line = describeRequest({ name: 'https://tracker.example/collect.js', initiatorType: 'script' }, manifest, all, PAGE);
  assert.equal(line?.tone, 'blocked');
  assert.equal(line?.verdict, 'Undeclared');
  assert.equal(line?.artefact, undefined);
});

test('stored cookies and keys are judged by declaration and consent', () => {
  assert.equal(describeStored('cookie', 'cc_cookie', manifest, none).tone, 'ok');
  assert.equal(describeStored('localStorage', 'theme', manifest, none).detail, 'Essential: needs no consent.');
  assert.equal(describeStored('cookie', '_stats_id', manifest, none).tone, 'blocked');
  assert.equal(describeStored('cookie', '_stats_id', manifest, all).tone, 'ok');
  const unknown = describeStored('localStorage', 'visits', manifest, all);
  assert.equal(unknown.verdict, 'Undeclared');
});

test('guard observations: blocked, recorded, allowed, and noise left out', () => {
  const base = { missing: [] as string[], artefact: null };
  const blocked = describeGuard({ ...base, kind: 'cookie', key: '_stats_id', artefact: 'stats_id', reason: 'unconsented', outcome: 'blocked', missing: ['analytics'] }, manifest, titles);
  assert.equal(blocked?.tone, 'blocked');
  assert.equal(blocked?.artefact, 'stats_id');
  assert.match(blocked?.detail ?? '', /“Recipe statistics” is not accepted/);

  const recorded = describeGuard({ ...base, kind: 'script', key: 'https://tracker.example/collect.js', reason: 'undeclared', outcome: 'allowed' }, manifest);
  assert.equal(recorded?.tone, 'recorded');
  assert.equal(recorded?.subject, 'Script tracker.example/collect.js');

  const allowed = describeGuard({ ...base, kind: 'script', key: `${VENDOR}/stats.js`, artefact: 'stats_script', reason: 'ok', outcome: 'allowed' }, manifest, titles);
  assert.equal(allowed?.tone, 'ok');

  assert.equal(describeGuard({ ...base, kind: 'cookie', key: 'cc_cookie', artefact: 'cc_cookie', reason: 'ok', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'script', key: `${PAGE}/assets/demo.js`, reason: 'first-party', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'cookie', key: '_stats_id', reason: 'deletion', outcome: 'allowed' }, manifest), null);
  assert.equal(describeGuard({ ...base, kind: 'network', key: VENDOR, reason: 'observed', outcome: 'allowed' }, manifest), null);
});

test('a policy violation is a blocked line', () => {
  const line = describeViolation({ blockedURI: 'https://tracker.example/collect.js', effectiveDirective: 'script-src-elem' });
  assert.equal(line.tone, 'blocked');
  assert.equal(line.subject, 'Script tracker.example/collect.js');
});

test('consent lines distinguish no decision from a rejection', () => {
  const categories = [
    { id: 'necessary', title: 'Strictly necessary', readOnly: true },
    { id: 'analytics', title: 'Recipe statistics', readOnly: false },
  ];
  assert.deepEqual(describeConsent(categories, false, none).map((line) => line.verdict), ['Always on', 'Not yet']);
  assert.deepEqual(describeConsent(categories, true, none).map((line) => line.verdict), ['Always on', 'Rejected']);
  assert.deepEqual(describeConsent(categories, true, all).map((line) => line.verdict), ['Always on', 'Accepted']);
});

test('cookieNames reads names only, sorted and unique', () => {
  assert.deepEqual(cookieNames('b=1; a=2; b=3'), ['a', 'b']);
  assert.deepEqual(cookieNames(''), []);
});
