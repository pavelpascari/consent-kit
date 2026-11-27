import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ID_PATTERN, parseSemver, type PresetDefinition, type PresetFact } from '@consent-kit/schema';
import { acmeAnalytics, adoptPreset, catalogue, plausible } from './index.ts';

const repo = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const label = (preset: PresetDefinition) => `${preset.id}@${preset.version}`;

/** Every fact of a preset, with a name for messages. */
function facts(preset: PresetDefinition): [string, PresetFact][] {
  return [
    ...Object.entries(preset.processor.facts).map(([field, fact]): [string, PresetFact] => [`processor.${field}`, fact]),
    ...preset.artefacts.map((entry): [string, PresetFact] => [entry.declares.id, entry]),
    ...(preset.statements ?? []).map((statement, index): [string, PresetFact] => [`statements[${index}]`, statement]),
  ];
}

describe.each(catalogue.map((preset) => [label(preset), preset] as const))('catalogue: %s', (_name, preset) => {
  it('has a valid id and version, unique in the catalogue', () => {
    expect(preset.id).toMatch(ID_PATTERN);
    expect(parseSemver(preset.version)).not.toBeNull();
    expect(catalogue.filter((other) => other.id === preset.id && other.version === preset.version)).toHaveLength(1);
  });

  it('sources every fact: a URL of the vendor (or, when synthetic, a file of this repository)', () => {
    // Every declared processor field except id and name needs a fact.
    const declared = Object.keys(preset.processor.declares).filter((field) => field !== 'id' && field !== 'name');
    expect(Object.keys(preset.processor.facts).sort()).toEqual(declared.sort());
    for (const [name, fact] of facts(preset)) {
      if (preset.synthetic) expect(existsSync(repo(fact.source)), `${name}: ${fact.source}`).toBe(true);
      else expect(fact.source, name).toMatch(/^https:\/\/\S+$/);
      // A verified fact says when it was read; an unverified one says what is open.
      if (fact.verified) expect(fact.checkedOn, name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      else expect(fact.note, name).toBeTruthy();
    }
    if (!preset.synthetic) expect(preset.docs).toMatch(/^https:\/\//);
  });

  it('is draft unless every fact is verified and its fixture ran green against the live vendor', () => {
    if (preset.status !== 'verified') return;
    expect(facts(preset).filter(([, fact]) => !fact.verified).map(([name]) => name)).toEqual([]);
    if (!preset.synthetic) expect(preset.fixture.lastRun).toMatchObject({ against: 'live', result: 'pass' });
  });

  it('expands, with its example parameters and with its fixture parameters, into a valid registry', () => {
    const registry = adoptPreset(preset, { locales: ['en', 'de'] });
    expect(registry.processors.map((processor) => processor.id)).toEqual([preset.processor.declares.id]);
    expect(registry.artefacts.map((artefact) => artefact.id)).toEqual(preset.artefacts.map((entry) => entry.declares.id));
    expect(JSON.stringify(registry)).not.toContain('${');
    expect(() => adoptPreset(preset, { with: preset.fixture.with })).not.toThrow();
  });

  it('has unique default ids, artefacts bound only to its own purpose slots, and texts in English and German', () => {
    const ids = [preset.processor.declares.id, ...preset.artefacts.map((entry) => entry.declares.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.keys(preset.purposes).length).toBeGreaterThan(0);
    for (const { declares } of preset.artefacts) {
      expect(declares.processor).toBeUndefined();
      for (const slot of declares.purposes) expect(Object.keys(preset.purposes)).toContain(slot);
      if (declares.description) expect(Object.keys(declares.description).sort()).toEqual(['de', 'en']);
    }
    for (const slot of Object.values(preset.purposes)) if (slot.expectedBasis) expect(slot.basisReason).toBeTruthy();
  });

  it('has a fixture that expects only artefacts it declares', () => {
    const ids = preset.artefacts.map((entry) => entry.declares.id);
    expect(preset.fixture.expect.length).toBeGreaterThan(0);
    for (const id of preset.fixture.expect) expect(ids).toContain(id);
    for (const [name, spec] of Object.entries(preset.parameters)) {
      if (spec.default === undefined) expect(preset.fixture.with, name).toHaveProperty(name);
    }
  });
});

describe('plausible', () => {
  it('ships as a draft whose fixture has not run', () => {
    expect(plausible.status).toBe('draft');
    expect(plausible.fixture.lastRun).toBeNull();
    expect(plausible.fixture.note).toContain('NOT YET RUN');
  });

  it('declares no cookie and no storage key', () => {
    expect(plausible.artefacts.map((entry) => entry.declares.kind)).toEqual(['script', 'endpoint']);
  });
});

describe('acme-analytics', () => {
  // Synthetic means verifiable offline: the vendor's "documentation" is its source code.
  const tag = readFileSync(repo('examples/static-site/vendor/analytics.js'), 'utf8');
  const server = readFileSync(repo('examples/static-site/src/server.ts'), 'utf8');

  it('declares what the fake vendor\'s tag really does', () => {
    const byId = Object.fromEntries(acmeAnalytics.artefacts.map((entry) => [entry.declares.id, entry.declares]));
    expect(server).toContain('`GET /analytics.js`');
    expect(byId.acme_script).toMatchObject({ kind: 'script', src: '${origin}/analytics.js' });
    expect(tag).toContain("var COOKIE = '_acme_id';");
    expect(tag).toContain('var COOKIE_DAYS = 90;');
    expect(tag).toContain('SameSite=Lax');
    expect(byId.acme_id).toMatchObject({ kind: 'cookie', name: '_acme_id', duration: '90d', sameSite: 'Lax' });
    expect(tag).toContain("localStorage.setItem('acme_last_page'");
    expect(byId.acme_last_page).toMatchObject({ kind: 'storage', area: 'local', key: 'acme_last_page' });
    expect(tag).toContain("new URL('/collect', script.src)");
    expect(byId.acme_collect).toMatchObject({ kind: 'endpoint', url: '${origin}/collect' });
    // Nothing else is written or contacted.
    expect(tag.match(/document\.cookie\s*=/g)).toHaveLength(1);
    expect(tag.match(/setItem\(/g)).toHaveLength(1);
  });

  it('defaults to the origin the example\'s vendor server listens on', () => {
    expect(server).toContain('export const DEFAULT_VENDOR_PORT = 4174;');
    expect(server).toContain("export const VENDOR_HOST = '127.0.0.1';");
    expect(acmeAnalytics.parameters.origin?.default).toBe('http://127.0.0.1:4174');
  });
});
