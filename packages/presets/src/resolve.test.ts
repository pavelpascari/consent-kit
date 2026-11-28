import { describe, expect, it } from 'vitest';
import { resolvePresets, validateRegistry as validateSchemaOnly, type PresetDefinition, type PresetUse, type Registry, type RegistrySource, type ValidationResult } from '@consent-kit/schema';
import { withRequiredStatements } from '../../schema/src/testing/complete.ts';
import { catalogue, parseRegistry, presetOrigin, validateRegistry } from './index.ts';

const text = (en: string) => ({ en });

function source(presets: PresetUse[], extra: Partial<Registry> = {}): RegistrySource {
  return withRequiredStatements<RegistrySource>({
    version: 1,
    controller: { name: 'Example', contact: 'privacy@example.org' },
    locales: ['en'],
    defaultLocale: 'en',
    purposes: [
      { id: 'essential', version: 1, basis: 'legitimate_interest', title: text('Essential'), description: text('Keeps the site working.'), dataCategories: [], retention: '182d' },
      { id: 'stats', version: 1, basis: 'consent', title: text('Statistics'), description: text('Counts page views to see which pages are read.'), dataCategories: ['usage_events'], retention: '90d' },
    ],
    processors: [],
    artefacts: [{ id: 'cc_cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', purposes: ['essential'] }],
    collectionPoints: [],
    ...extra,
    presets,
  });
}

const errorsOf = (result: ValidationResult) => (result.ok ? [] : result.errors);
const rules = (result: ValidationResult) => errorsOf(result).map((error) => [error.rule, error.path]);
const PLAUSIBLE: PresetUse = { use: 'plausible', version: 1, purpose: 'stats', with: { script: 'pa-abc123.js' } };

describe('adopting a preset', () => {
  it('expands into an ordinary processor and artefacts, after the hand-written ones', () => {
    const result = validateRegistry(source([PLAUSIBLE]));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry).not.toHaveProperty('presets');
    expect(result.registry.processors).toEqual([
      { id: 'plausible', name: 'Plausible Analytics', legalEntity: 'Plausible Insights OÜ', country: 'EE', dpaUrl: 'https://plausible.io/dpa', privacyUrl: 'https://plausible.io/privacy' },
    ]);
    expect(result.registry.artefacts).toEqual([
      { id: 'cc_cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', purposes: ['essential'] },
      { id: 'plausible_script', kind: 'script', src: 'https://plausible.io/js/pa-abc123.js', purposes: ['stats'], processor: 'plausible' },
      { id: 'plausible_event', kind: 'endpoint', url: 'https://plausible.io/api/event', purposes: ['stats'], processor: 'plausible' },
    ]);
  });

  it('says which preset and version every expanded entry came from', () => {
    const result = validateRegistry(source([PLAUSIBLE]));
    if (!result.ok) throw new Error('invalid');
    expect(result.presets?.applied).toEqual([
      {
        index: 0,
        preset: 'plausible',
        version: '1.0.0',
        status: 'draft',
        synthetic: false,
        parameters: { script: 'pa-abc123.js' },
        purposes: { analytics: 'stats' },
        processor: { id: 'plausible', defaultId: 'plausible' },
        artefacts: [
          { id: 'plausible_script', defaultId: 'plausible_script' },
          { id: 'plausible_event', defaultId: 'plausible_event' },
        ],
        unverified: [],
      },
    ]);
    const applied = result.presets!.applied;
    expect(presetOrigin(applied, 'artefacts', 'plausible_event')?.preset).toBe('plausible');
    expect(presetOrigin(applied, 'processors', 'plausible')?.version).toBe('1.0.0');
    expect(presetOrigin(applied, 'artefacts', 'cc_cookie')).toBeUndefined();
    expect(result.presets?.overrides).toEqual([]);
    expect(result.presets?.warnings).toEqual([]);
  });

  it('accepts an exact version, the project\'s own ids and several purposes spelled out', () => {
    const result = validateRegistry(
      source([{ use: 'plausible', version: '1.0.0', purposes: { analytics: 'stats' }, with: { script: 'pa-abc123.js' }, ids: { plausible: 'stats-vendor', plausible_script: 'stats_tag' } }]),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry.processors.map((processor) => processor.id)).toEqual(['stats-vendor']);
    expect(result.registry.artefacts.map((artefact) => [artefact.id, artefact.processor])).toEqual([
      ['cc_cookie', undefined],
      ['stats_tag', 'stats-vendor'],
      ['plausible_event', 'stats-vendor'],
    ]);
    // A rename is not drift from the documented default.
    expect(result.presets?.overrides).toEqual([]);
    expect(result.presets?.applied[0]?.artefacts[0]).toEqual({ id: 'stats_tag', defaultId: 'plausible_script' });
  });

  it('reads the same from YAML, with source positions on errors', () => {
    const yaml = `version: 1
controller: { name: Example, contact: privacy@example.org, dpo: false, supervisoryAuthority: { name: Example Data Protection Authority } }
locales: [en]
defaultLocale: en
purposes:
  - id: stats
    version: 1
    basis: consent
    title: { en: Statistics }
    description: { en: Counts page views to see which pages are read. }
    dataCategories: [usage_events]
    retention: 90d
    automatedDecisionMaking: false
    dataSubjects: [visitors]
processors: []
artefacts: []
collectionPoints: []
presets:
  - use: plausible
    version: 1
    purpose: stats
    with: { script: pa-abc123.js }
receipts: { endpoint: /consent-receipts }
`;
    const ok = parseRegistry(yaml);
    expect(ok.ok && ok.registry.artefacts.map((artefact) => artefact.id)).toEqual(['plausible_script', 'plausible_event']);

    const broken = parseRegistry(yaml.replace('use: plausible', 'use: plausibel'));
    expect(errorsOf(broken)).toHaveLength(1);
    expect(errorsOf(broken)[0]).toMatchObject({ rule: 'preset/unknown', path: '/presets/0/use', line: 19 });
    expect(errorsOf(broken)[0]?.message).toContain('Known presets: "acme-analytics", "plausible"');
  });

  it('keeps only the registry\'s locales of a preset\'s texts, and warns when one is missing', () => {
    const acme: PresetUse = { use: 'acme-analytics', version: 1, purpose: 'stats' };
    const english = validateRegistry(source([acme]));
    expect(english.ok && english.registry.artefacts.find((artefact) => artefact.id === 'acme_id')?.description).toEqual({ en: 'Random visitor id used to count returning visitors.' });

    const french = source([acme], { locales: ['en', 'fr'] });
    french.purposes = french.purposes.map((purpose) => ({ ...purpose, title: { ...purpose.title, fr: 'x' }, description: { en: purpose.description.en!, fr: 'Compte les pages vues pour savoir lesquelles sont lues.' } }));
    const result = validateRegistry(french);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry.artefacts.find((artefact) => artefact.id === 'acme_id')).not.toHaveProperty('description');
    expect(result.presets?.warnings.map((warning) => warning.code)).toEqual(['preset/missing-locale', 'preset/missing-locale']);
  });
});

describe('overrides', () => {
  const proxied: PresetUse = {
    ...PLAUSIBLE,
    exclude: [],
    overrides: {
      processor: { subjectRequestProcess: 'Write to privacy@example.org.', dpaUrl: null },
      artefacts: { plausible_script: { src: '/js/script.js' }, plausible_event: { url: '/api/event' } },
    },
  };

  it('apply to any field and are always recorded with the documented default and its source', () => {
    const result = validateRegistry(source([proxied]));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry.artefacts.find((artefact) => artefact.id === 'plausible_script')).toMatchObject({ src: '/js/script.js' });
    expect(result.registry.processors[0]).toEqual({ id: 'plausible', name: 'Plausible Analytics', legalEntity: 'Plausible Insights OÜ', country: 'EE', privacyUrl: 'https://plausible.io/privacy', subjectRequestProcess: 'Write to privacy@example.org.' });
    expect(result.presets?.overrides).toEqual([
      { index: 0, preset: 'plausible', version: '1.0.0', target: 'processor', id: 'plausible', defaultId: 'plausible', change: 'field', field: 'subjectRequestProcess', documented: undefined, local: 'Write to privacy@example.org.', source: undefined },
      { index: 0, preset: 'plausible', version: '1.0.0', target: 'processor', id: 'plausible', defaultId: 'plausible', change: 'field', field: 'dpaUrl', documented: 'https://plausible.io/dpa', local: undefined, source: 'https://plausible.io/dpa' },
      { index: 0, preset: 'plausible', version: '1.0.0', target: 'artefact', id: 'plausible_script', defaultId: 'plausible_script', change: 'field', field: 'src', documented: 'https://plausible.io/js/pa-abc123.js', local: '/js/script.js', source: 'https://plausible.io/docs/proxy/guides/nginx' },
      { index: 0, preset: 'plausible', version: '1.0.0', target: 'artefact', id: 'plausible_event', defaultId: 'plausible_event', change: 'field', field: 'url', documented: 'https://plausible.io/api/event', local: '/api/event', source: 'https://plausible.io/docs/events-api' },
    ]);
  });

  it('record an excluded artefact', () => {
    const result = validateRegistry(source([{ use: 'acme-analytics', version: 1, purpose: 'stats', exclude: ['acme_last_page'] }]));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry.artefacts.map((artefact) => artefact.id)).toEqual(['cc_cookie', 'acme_script', 'acme_id', 'acme_collect']);
    expect(result.presets?.overrides).toEqual([
      { index: 0, preset: 'acme-analytics', version: '1.0.0', target: 'artefact', id: 'acme_last_page', defaultId: 'acme_last_page', change: 'excluded', source: 'examples/static-site/vendor/analytics.js' },
    ]);
  });

  it('warn about an override that changes nothing, and do not record it', () => {
    const result = validateRegistry(source([{ ...PLAUSIBLE, overrides: { processor: { country: 'EE' } } }]));
    expect(result.ok && result.presets?.overrides).toEqual([]);
    expect(result.ok && result.presets?.warnings).toMatchObject([{ code: 'preset/redundant-override', path: '/presets/0/overrides/processor/country' }]);
  });

  it('are validated like hand-written values, with the error pointing at the presets entry', () => {
    const result = validateRegistry(source([{ ...PLAUSIBLE, overrides: { processor: { country: 'US' } } }]));
    expect(rules(result)).toEqual([['processor/missing-transfer-mechanism', '/presets/0']]);
    expect(errorsOf(result)[0]?.message).toContain('written by preset "plausible@1.0.0"');

    const shape = validateRegistry(source([{ use: 'acme-analytics', version: 1, purpose: 'stats', overrides: { artefacts: { acme_id: { duration: 'a year' } } } }]));
    expect(rules(shape)).toEqual([['cookie/invalid-duration', '/presets/0']]);
  });

  it('may declare the stylesheets and fonts a tool loads, which can only be bound to a purpose that is not based on consent', () => {
    const withFont: PresetDefinition = structuredClone(catalogue.find((preset) => preset.id === 'acme-analytics')!);
    withFont.artefacts.push(
      { declares: { id: 'acme_css', kind: 'stylesheet', src: '${origin}/widget.css', purposes: ['analytics'] }, source: 'test', verified: true, checkedOn: '2026-11-27' },
      { declares: { id: 'acme_font', kind: 'font', src: '${origin}/fonts/', purposes: ['analytics'] }, source: 'test', verified: true, checkedOn: '2026-11-27' },
    );
    const use = (purpose: string) => validateSchemaOnly(source([{ use: 'acme-analytics', version: 1, purpose }]), { presets: [withFont] });

    const essential = use('essential');
    if (!essential.ok) throw new Error(JSON.stringify(essential.errors));
    expect(essential.registry.artefacts.filter((artefact) => artefact.kind === 'stylesheet' || artefact.kind === 'font')).toEqual([
      { id: 'acme_css', kind: 'stylesheet', src: 'http://127.0.0.1:4174/widget.css', purposes: ['essential'], processor: 'acme-analytics' },
      { id: 'acme_font', kind: 'font', src: 'http://127.0.0.1:4174/fonts/', purposes: ['essential'], processor: 'acme-analytics' },
    ]);

    const consent = use('stats');
    expect(rules(consent)).toEqual([
      ['artefact/consent-not-enforceable', '/presets/0'],
      ['artefact/consent-not-enforceable', '/presets/0'],
    ]);
    expect(errorsOf(consent)[0]?.message).toContain('nothing can hold it back until consent');
  });

  it('cannot change an id or a kind, name an unknown artefact or field, or both exclude and override', () => {
    const result = validateRegistry(
      source([
        {
          use: 'acme-analytics',
          version: 1,
          purpose: 'stats',
          ids: { acme_cookie: 'visitor' },
          exclude: ['acme_pixel', 'acme_collect'],
          overrides: { processor: { id: 'acme' }, artefacts: { acme_script: { kind: 'pixel', href: '/x' }, acme_tag: { src: '/x' }, acme_collect: { url: '/c' } } },
        },
      ]),
    );
    expect(rules(result)).toEqual([
      ['preset/override', '/presets/0/ids/acme_cookie'],
      ['preset/override', '/presets/0/exclude/0'],
      ['preset/override', '/presets/0/overrides/artefacts/acme_tag'],
      ['preset/override', '/presets/0/overrides/artefacts/acme_collect'],
      ['preset/override', '/presets/0/overrides/processor/id'],
      ['preset/override', '/presets/0/overrides/artefacts/acme_script/kind'],
      ['preset/override', '/presets/0/overrides/artefacts/acme_script/href'],
    ]);
    const messages = errorsOf(result).map((error) => error.message);
    expect(messages[0]).toContain('Its artefacts are: "acme_script", "acme_id", "acme_last_page", "acme_collect".');
    expect(messages[4]).toContain('Rename it under "ids" instead: ids: { acme-analytics: <your id> }');
    expect(messages[6]).toContain('Its fields are: purposes, processor, description, src.');
  });
});

describe('conflicts', () => {
  it('rejects an unknown preset and an unknown version, listing what exists', () => {
    expect(rules(validateRegistry(source([{ ...PLAUSIBLE, use: 'matomo' }])))).toEqual([['preset/unknown', '/presets/0/use']]);
    for (const version of [2, '1.4.0', 'latest', '1', -1]) {
      const result = validateRegistry(source([{ ...PLAUSIBLE, version }]));
      expect(rules(result)).toEqual([['preset/unknown', '/presets/0/version']]);
      expect(errorsOf(result)[0]?.message).toContain('available: 1.0.0');
    }
  });

  it('rejects an id that a hand-written entry or another preset already uses', () => {
    const handWritten = validateRegistry(
      source([PLAUSIBLE], {
        processors: [{ id: 'plausible', name: 'Plausible', country: 'EE' }],
        artefacts: [{ id: 'plausible_script', kind: 'script', src: 'https://plausible.io/js/script.js', processor: 'plausible', purposes: ['stats'] }],
      }),
    );
    expect(rules(handWritten)).toEqual([
      ['preset/id-collision', '/presets/0'],
      ['preset/id-collision', '/presets/0'],
    ]);
    expect(errorsOf(handWritten)[0]?.message).toBe(
      'Preset "plausible@1.0.0" declares the processor "plausible", but /processors/0 already uses that id. A preset declares its tool completely: remove the hand-written entry, or keep both by renaming the preset\'s: ids: { plausible: <another id> }.',
    );
    expect(errorsOf(handWritten)[1]?.message).toContain('the artefact "plausible_script", but /artefacts/0 already uses that id');

    const twice = validateRegistry(source([PLAUSIBLE, PLAUSIBLE]));
    expect(rules(twice)).toEqual([
      ['preset/id-collision', '/presets/1'],
      ['preset/id-collision', '/presets/1'],
      ['preset/id-collision', '/presets/1'],
    ]);
    expect(errorsOf(twice)[0]?.message).toContain('/presets/0 (preset "plausible") already uses that id');

    const renamed = validateRegistry(source([PLAUSIBLE, { ...PLAUSIBLE, with: { script: 'pa-other.js' }, ids: { plausible: 'plausible-2', plausible_script: 'plausible_script_2', plausible_event: 'plausible_event_2' } }]));
    expect(renamed.ok).toBe(true);
  });

  it('rejects a purpose slot that is not mapped, not known, or mapped to an undeclared purpose', () => {
    const { purpose: _purpose, ...unmapped } = PLAUSIBLE;
    const missing = validateRegistry(source([unmapped]));
    expect(rules(missing)).toEqual([['preset/purpose', '/presets/0']]);
    expect(errorsOf(missing)[0]?.message).toBe(
      'Preset "plausible@1.0.0" needs a purpose for "analytics" (aggregate visitor statistics). Set "purpose" to the id of one of your purposes: "essential", "stats".',
    );
    expect(rules(validateRegistry(source([{ ...unmapped, purposes: { tracking: 'stats' } }])))).toEqual([['preset/purpose', '/presets/0/purposes/tracking']]);
    expect(rules(validateRegistry(source([{ ...PLAUSIBLE, purpose: 'marketing' }])))).toEqual([['preset/purpose', '/presets/0/purpose']]);
    expect(rules(validateRegistry(source([{ ...PLAUSIBLE, purposes: { analytics: 'stats' } }])))).toEqual([['preset/purpose', '/presets/0/purpose']]);
  });

  it('warns, and never decides, when the purpose has another lawful basis than the preset expects', () => {
    const result = validateRegistry(source([{ use: 'acme-analytics', version: 1, purpose: 'essential' }]));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.registry.artefacts.find((artefact) => artefact.id === 'acme_id')?.purposes).toEqual(['essential']);
    expect(result.presets?.warnings).toEqual([
      {
        code: 'preset/basis-mismatch',
        path: '/presets/0/purpose',
        message:
          'Preset "acme-analytics@1.0.0": slot "analytics" is bound to purpose "essential", whose basis is "legitimate_interest"; the preset expects "consent" (the tag stores a visitor id cookie and a localStorage key on the device). The lawful basis is your decision; confirm it is the right one.',
      },
    ]);
    // Plausible documents no device storage, so the preset expects no particular basis.
    const plausible = validateRegistry(source([{ ...PLAUSIBLE, purpose: 'essential' }]));
    expect(plausible.ok && plausible.presets?.warnings).toEqual([]);
  });

  it('rejects parameters that are missing, unknown or of the wrong shape', () => {
    const { with: _with, ...bare } = PLAUSIBLE;
    const missing = validateRegistry(source([bare]));
    expect(rules(missing)).toEqual([['preset/parameter', '/presets/0']]);
    expect(errorsOf(missing)[0]?.message).toContain('needs the parameter "script"');
    expect(errorsOf(missing)[0]?.message).toContain('with: { script: pa-XXXXX.js }');
    expect(rules(validateRegistry(source([{ ...PLAUSIBLE, with: { script: 'pa-abc.js', domain: 'example.org' } }])))).toEqual([['preset/parameter', '/presets/0/with/domain']]);
    expect(rules(validateRegistry(source([{ ...PLAUSIBLE, with: { script: 'https://evil.example/x.js' } }])))).toEqual([['preset/parameter', '/presets/0/with/script']]);
    for (const origin of ['127.0.0.1:4174', 'http://127.0.0.1:4174/', 'ftp://127.0.0.1', 'http://127.0.0.1:4174/path']) {
      expect(rules(validateRegistry(source([{ use: 'acme-analytics', version: 1, purpose: 'stats', with: { origin } }])))).toEqual([['preset/parameter', '/presets/0/with/origin']]);
    }
    expect(rules(validateRegistry({ ...source([]), presets: [{ ...PLAUSIBLE, with: { script: ['a'] } }] }))).toEqual([['schema/type', '/presets/0/with/script']]);
  });

  it('is invalid without a catalogue, and an empty presets list is just a registry', () => {
    // The schema package's own validator knows no presets unless it is given a catalogue.
    const bare = validateSchemaOnly(source([PLAUSIBLE]));
    expect(rules(bare)).toEqual([['preset/unresolved', '/presets']]);
    const result = resolvePresets(source([PLAUSIBLE]), []);
    expect(!result.ok && result.errors.map((error) => error.rule)).toEqual(['preset/unknown']);
    const empty = validateRegistry(source([]));
    expect(empty.ok && empty.registry).not.toHaveProperty('presets');
    expect(empty.ok && empty.presets).toBeUndefined();
  });

  it('reports a placeholder the preset does not define as the preset\'s fault', () => {
    const broken: PresetDefinition = structuredClone(catalogue.find((preset) => preset.id === 'plausible')!);
    broken.artefacts[0]!.declares = { id: 'plausible_script', kind: 'script', src: 'https://${host}/js/${script}', purposes: ['analytics'] };
    const result = resolvePresets(source([PLAUSIBLE]), [broken]);
    expect(!result.ok && result.errors.map((error) => error.message)).toEqual([
      'Preset "plausible@1.0.0" refers to a parameter "host" that it does not define. This is a fault in the preset, not in your registry; please report it.',
    ]);
  });
});
