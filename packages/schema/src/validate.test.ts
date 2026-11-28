import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  RULES,
  isAbsoluteUrl,
  parseRegistry,
  pathCovers,
  registrySchema,
  validateRegistry,
  type Registry,
  type RuleCode,
  type ValidationResult,
} from './index.ts';
import { withRequiredStatements } from './testing/complete.ts';

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const fixtureYaml = read('../fixtures/vacation-planner.registry.yaml');

/** A small valid registry. Each test mutates a fresh copy. */
function valid(): Registry {
  return withRequiredStatements({
    version: 1,
    controller: { name: 'Example', contact: 'privacy@example.org' },
    locales: ['en', 'de'],
    defaultLocale: 'en',
    purposes: [
      {
        id: 'essential',
        version: 1,
        basis: 'legitimate_interest',
        title: { en: 'Essential', de: 'Notwendig' },
        description: { en: 'Remembers your cookie choices.', de: 'Speichert Ihre Cookie-Auswahl.' },
        dataCategories: ['consent_choices'],
        retention: '182d',
        processors: ['cloudflare'],
      },
      {
        id: 'analytics',
        version: 1,
        basis: 'consent',
        default: 'denied',
        title: { en: 'Statistics', de: 'Statistik' },
        description: {
          en: 'Counts page views without cookies to see which guides are read.',
          de: 'Zählt Seitenaufrufe ohne Cookies, um zu sehen, welche Reiseführer gelesen werden.',
        },
        dataCategories: ['usage_events'],
        retention: '365d',
      },
    ],
    processors: [
      { id: 'plausible', name: 'Plausible', country: 'EE' },
      { id: 'cloudflare', name: 'Cloudflare', country: 'US', transferMechanism: 'dpf' },
    ],
    artefacts: [
      { id: 'cc_cookie', kind: 'cookie', name: 'cc_cookie', duration: '182d', purposes: ['essential'] },
      {
        id: 'plausible_script',
        kind: 'script',
        src: 'https://plausible.io/js/script.js',
        processor: 'plausible',
        purposes: ['analytics'],
      },
      { id: 'prefs', kind: 'storage', area: 'local', key: 'prefs', purposes: ['essential'] },
    ],
    collectionPoints: [
      { id: 'contact_form', fields: [{ name: 'email', purpose: 'essential', required: true }] },
    ],
  });
}

/** A valid registry with `mutate` applied. Typed loosely so tests can break the shape. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mutated(mutate: (registry: any) => void): unknown {
  const registry = valid();
  mutate(registry);
  return registry;
}

function errorsOf(result: ValidationResult) {
  if (result.ok) throw new Error('expected validation to fail, but it passed');
  return result.errors;
}

function expectRule(input: unknown, rule: RuleCode, path: string) {
  const errors = errorsOf(validateRegistry(input));
  expect(errors.map((error) => ({ rule: error.rule, path: error.path }))).toContainEqual({ rule, path });
  for (const error of errors) expect(error.message.length).toBeGreaterThan(20);
}

function expectValid(input: unknown) {
  const result = validateRegistry(input);
  expect(result.ok ? [] : result.errors).toEqual([]);
}

describe('validateRegistry', () => {
  it('accepts a valid registry and returns it', () => {
    const input = valid();
    const result = validateRegistry(input);
    expect(result).toEqual({ ok: true, registry: input });
  });

  it('accepts an empty but complete registry', () => {
    expectValid(
      mutated((r) => {
        r.purposes = [];
        r.processors = [];
        r.artefacts = [];
        r.collectionPoints = [];
      }),
    );
  });

  it.each([null, undefined, 42, 'registry', [], {}])('rejects %j without throwing', (input) => {
    expect(validateRegistry(input).ok).toBe(false);
  });

  it('only reports documented rule codes', () => {
    const errors = errorsOf(validateRegistry({}));
    for (const error of errors) expect(Object.keys(RULES)).toContain(error.rule);
  });
});

describe('schema rules', () => {
  it('requires top-level fields', () => {
    expectRule(mutated((r) => delete r.controller), 'schema/required', '/controller');
  });

  it('requires nested fields', () => {
    expectRule(mutated((r) => delete r.purposes[0].retention), 'schema/required', '/purposes/0/retention');
    expectRule(mutated((r) => delete r.artefacts[1].src), 'schema/required', '/artefacts/1/src');
    expectRule(mutated((r) => delete r.artefacts[0].kind), 'schema/required', '/artefacts/0/kind');
  });

  it('rejects unknown fields, including fields of another artefact kind', () => {
    expectRule(mutated((r) => (r.purposes[0].titel = {})), 'schema/unknown-property', '/purposes/0/titel');
    expectRule(mutated((r) => (r.artefacts[1].duration = '1d')), 'schema/unknown-property', '/artefacts/1/duration');
  });

  it('rejects wrong types', () => {
    expectRule(mutated((r) => (r.purposes[0].version = '1')), 'schema/type', '/purposes/0/version');
    expectRule(mutated((r) => (r.artefacts = {})), 'schema/type', '/artefacts');
  });

  it('rejects values outside an enum', () => {
    expectRule(mutated((r) => (r.purposes[0].basis = 'convenience')), 'schema/enum', '/purposes/0/basis');
    expectRule(mutated((r) => (r.artefacts[0].kind = 'beacon')), 'schema/enum', '/artefacts/0/kind');
    expectRule(mutated((r) => (r.artefacts[2].area = 'cache')), 'schema/enum', '/artefacts/2/area');
    expectRule(mutated((r) => (r.processors[1].transferMechanism = 'trust')), 'schema/enum', '/processors/1/transferMechanism');
    expectRule(mutated((r) => (r.version = 2)), 'schema/enum', '/version');
  });

  it.each(['Analytics', '1st', 'has space', '', '-x'])('rejects the id %j', (id) => {
    expectRule(mutated((r) => (r.purposes[1].id = id)), 'schema/id-format', '/purposes/1/id');
  });

  it.each(['a', 'analytics', 'correction_reply', 'ga-4', 'x1'])('accepts the id %j', (id) => {
    expectValid(
      mutated((r) => {
        r.purposes[1].id = id;
        r.artefacts[1].purposes = [id];
      }),
    );
  });

  it('rejects malformed country codes and locales', () => {
    expectRule(mutated((r) => (r.processors[0].country = 'Estonia')), 'schema/format', '/processors/0/country');
    expectRule(mutated((r) => (r.locales = ['en', 'german!'])), 'schema/format', '/locales/1');
    expectRule(mutated((r) => (r.purposes[0].title['not a locale'] = 'x')), 'schema/format', '/purposes/0/title/not a locale');
  });

  it('rejects empty localized strings', () => {
    expectRule(mutated((r) => (r.purposes[0].title.de = '')), 'schema/format', '/purposes/0/title/de');
  });

  describe('exactly one of name/pattern on cookies', () => {
    it('accepts a pattern instead of a name', () => {
      expectValid(
        mutated((r) => {
          delete r.artefacts[0].name;
          r.artefacts[0].pattern = '^cc_';
        }),
      );
    });
    it('rejects neither', () => {
      expectRule(mutated((r) => delete r.artefacts[0].name), 'schema/exactly-one-of', '/artefacts/0');
    });
    it('rejects both', () => {
      expectRule(mutated((r) => (r.artefacts[0].pattern = '^cc_')), 'schema/exactly-one-of', '/artefacts/0');
    });
    it('reports a single error naming both fields', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.artefacts[0].name)));
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toMatch(/"name".*"pattern"/);
    });
  });

  describe('exactly one of key/pattern on storage', () => {
    it('accepts a pattern instead of a key', () => {
      expectValid(
        mutated((r) => {
          delete r.artefacts[2].key;
          r.artefacts[2].pattern = '^prefs:';
        }),
      );
    });
    it('rejects neither, naming key and pattern', () => {
      const input = mutated((r) => delete r.artefacts[2].key);
      expectRule(input, 'schema/exactly-one-of', '/artefacts/2');
      expect(errorsOf(validateRegistry(input))[0]?.message).toMatch(/"key".*"pattern"/);
    });
    it('rejects both', () => {
      expectRule(mutated((r) => (r.artefacts[2].pattern = '^p')), 'schema/exactly-one-of', '/artefacts/2');
    });
  });
});

describe('semantic rules', () => {
  describe('id/duplicate', () => {
    it.each(['purposes', 'processors', 'artefacts', 'collectionPoints'])('rejects duplicate ids in %s', (section) => {
      expectRule(
        mutated((r) => r[section].push(structuredClone(r[section][0]))),
        'id/duplicate',
        `/${section}/${valid()[section as 'purposes'].length}/id`,
      );
    });
    it('allows the same id in different sections', () => {
      expectValid(
        mutated((r) => {
          r.processors[0].id = 'analytics';
          r.artefacts[1].processor = 'analytics';
          r.artefacts[1].id = 'analytics';
        }),
      );
    });
  });

  describe('collection-point/duplicate-field', () => {
    it('rejects a field declared twice', () => {
      expectRule(
        mutated((r) => r.collectionPoints[0].fields.push({ name: 'email', purpose: 'analytics' })),
        'collection-point/duplicate-field',
        '/collectionPoints/0/fields/1/name',
      );
    });
  });

  describe('references', () => {
    it('rejects an artefact with an unknown purpose', () => {
      expectRule(
        mutated((r) => r.artefacts[1].purposes.push('marketing')),
        'artefact/unknown-purpose',
        '/artefacts/1/purposes/1',
      );
    });
    it('rejects an artefact with an unknown processor', () => {
      expectRule(mutated((r) => (r.artefacts[1].processor = 'plausibel')), 'artefact/unknown-processor', '/artefacts/1/processor');
    });
    it('rejects a collection-point field with an unknown purpose', () => {
      expectRule(
        mutated((r) => (r.collectionPoints[0].fields[0].purpose = 'newsletter')),
        'collection-field/unknown-purpose',
        '/collectionPoints/0/fields/0/purpose',
      );
    });
    it('suggests the declared ids', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.artefacts[1].processor = 'plausibel'))));
      expect(errors[0]?.message).toContain('plausible, cloudflare');
    });
  });

  describe('artefact/no-purpose', () => {
    it('rejects an empty purposes list', () => {
      expectRule(mutated((r) => (r.artefacts[0].purposes = [])), 'artefact/no-purpose', '/artefacts/0/purposes');
    });
    it('rejects a missing purposes list', () => {
      expectRule(mutated((r) => delete r.artefacts[0].purposes), 'artefact/no-purpose', '/artefacts/0/purposes');
    });
  });

  describe('collection-field/no-purpose', () => {
    it('rejects a field without a purpose', () => {
      expectRule(
        mutated((r) => delete r.collectionPoints[0].fields[0].purpose),
        'collection-field/no-purpose',
        '/collectionPoints/0/fields/0/purpose',
      );
    });
  });

  describe('artefact/third-party-without-processor', () => {
    it.each([
      { kind: 'script', src: 'https://cdn.example.com/a.js' },
      { kind: 'script', src: '//cdn.example.com/a.js' },
      { kind: 'iframe', src: 'https://www.youtube-nocookie.com' },
      { kind: 'pixel', url: 'https://t.example.com/p.gif' },
      { kind: 'endpoint', url: 'https://api.example.com/collect' },
    ])('rejects $kind with an absolute URL and no processor', (extra) => {
      expectRule(
        mutated((r) => r.artefacts.push({ id: 'thing', purposes: ['analytics'], ...extra })),
        'artefact/third-party-without-processor',
        '/artefacts/3',
      );
    });
    it.each([
      { kind: 'script', src: '/js/app.js' },
      { kind: 'endpoint', url: '/api/corrections' },
      { kind: 'cookie', name: 'session', duration: 'session' },
      { kind: 'storage', area: 'session', key: 'draft' },
      { kind: 'script', src: 'https://cdn.example.com/a.js', processor: 'cloudflare' },
    ])('accepts $kind that is first-party or has a processor', (extra) => {
      expectValid(mutated((r) => r.artefacts.push({ id: 'thing', purposes: ['essential'], ...extra })));
    });
  });

  describe('purpose/reserved-id', () => {
    it('rejects a purpose called "necessary"', () => {
      expectRule(mutated((r) => (r.purposes[0].id = 'necessary')), 'purpose/reserved-id', '/purposes/0/id');
    });
  });

  describe('artefact URLs that a browser reads differently from a person', () => {
    const script = (src: string, processor?: string) => (r: any) => r.artefacts.push({ id: 'x', kind: 'script', src, purposes: ['essential'], ...(processor ? { processor } : {}) });
    it.each(['/\\evil.example/x.js', '\\/evil.example/x.js', '/\t/evil.example/x.js', '/a\n.js', ' https://evil.example/x.js', 'js/app.js', 'https://'])('rejects %j', (src) => {
      const errors = errorsOf(validateRegistry(mutated(script(src, 'cloudflare'))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['artefact/unsupported-url', '/artefacts/3/src']]);
    });
    it('treats a protocol-relative URL as third-party', () => {
      expectRule(mutated(script('//evil.example/x.js')), 'artefact/third-party-without-processor', '/artefacts/3');
      expectValid(mutated(script('//cdn.example/x.js', 'cloudflare')));
      expectValid(mutated(script('/js/app.js?v=2')));
    });
  });

  describe('artefact/unsupported-url', () => {
    it.each([
      [{ kind: 'script', src: 'data:text/javascript,alert(1)' }, '/artefacts/3/src'],
      [{ kind: 'iframe', src: 'javascript:void(0)' }, '/artefacts/3/src'],
      [{ kind: 'endpoint', url: 'wss://live.example.com' }, '/artefacts/3/url'],
    ])('rejects %o', (extra, path) => {
      expectRule(
        mutated((r) => r.artefacts.push({ id: 'thing', purposes: ['essential'], processor: 'cloudflare', ...extra })),
        'artefact/unsupported-url',
        path,
      );
    });
  });

  describe('script/multiple-consent-purposes', () => {
    const withMarketing = (purposes: string[], kind = 'script') =>
      mutated((r) => {
        r.purposes.push({ ...r.purposes[1], id: 'marketing' });
        r.artefacts.push(
          kind === 'script'
            ? { id: 'thing', kind, src: '/js/both.js', purposes }
            : { id: 'thing', kind: 'cookie', name: '_both', duration: '30d', purposes },
        );
      });
    it('rejects a script bound to two consent purposes', () => {
      expectRule(withMarketing(['analytics', 'marketing']), 'script/multiple-consent-purposes', '/artefacts/3/purposes');
    });
    it('accepts one consent purpose next to non-consent ones', () => {
      expectValid(withMarketing(['essential', 'marketing']));
    });
    it('accepts a cookie bound to two consent purposes', () => {
      expectValid(withMarketing(['analytics', 'marketing'], 'cookie'));
    });
  });

  describe('purpose defaults', () => {
    it('rejects a consent purpose that defaults to granted', () => {
      expectRule(mutated((r) => (r.purposes[1].default = 'granted')), 'purpose/consent-default-not-denied', '/purposes/1/default');
    });
    it('accepts a consent purpose without a default', () => {
      expectValid(mutated((r) => delete r.purposes[1].default));
    });
    it.each(['denied', 'granted'])('rejects default "%s" on a non-consent purpose', (value) => {
      expectRule(mutated((r) => (r.purposes[0].default = value)), 'purpose/default-on-non-consent', '/purposes/0/default');
    });
  });

  describe('processor/missing-transfer-mechanism', () => {
    it.each(['US', 'GB', 'CH', 'IN'])('rejects a processor in %s without a transfer mechanism', (country) => {
      expectRule(
        mutated((r) => r.processors.push({ id: 'vendor', name: 'Vendor', country }) && r.purposes[0].processors.push('vendor')),
        'processor/missing-transfer-mechanism',
        '/processors/2',
      );
    });
    it('applies to first-party processors too', () => {
      expectRule(
        mutated((r) => r.processors.push({ id: 'self', name: 'Us', country: 'US', firstParty: true }) && r.purposes[0].processors.push('self')),
        'processor/missing-transfer-mechanism',
        '/processors/2',
      );
    });
    it.each(['DE', 'EE', 'IS', 'LI', 'NO'])('accepts a processor in %s without one', (country) => {
      expectValid(mutated((r) => r.processors.push({ id: 'vendor', name: 'Vendor', country }) && r.purposes[0].processors.push('vendor')));
    });
    it('accepts a processor outside the EEA with one', () => {
      expectValid(mutated((r) => r.processors.push({ id: 'vendor', name: 'Vendor', country: 'GB', transferMechanism: 'adequacy' }) && r.purposes[0].processors.push('vendor')));
    });
  });

  describe('locales', () => {
    it('rejects a defaultLocale that is not declared', () => {
      expectRule(mutated((r) => (r.defaultLocale = 'fr')), 'locale/default-not-declared', '/defaultLocale');
    });
    it.each([
      ['purpose title', (r: any) => delete r.purposes[0].title.de, '/purposes/0/title'],
      ['purpose description', (r: any) => delete r.purposes[1].description.en, '/purposes/1/description'],
      ['artefact description', (r: any) => (r.artefacts[0].description = { en: 'Stores choices.' }), '/artefacts/0/description'],
      ['field notice', (r: any) => (r.collectionPoints[0].fields[0].notice = { de: 'Nur für die Antwort.' }), '/collectionPoints/0/fields/0/notice'],
    ])('rejects a %s that lacks a declared locale', (_name, mutate, path) => {
      expectRule(mutated(mutate), 'locale/missing-text', path);
    });
    it('accepts optional texts that cover every locale', () => {
      expectValid(
        mutated((r) => {
          r.artefacts[0].description = { en: 'Stores choices.', de: 'Speichert die Auswahl.' };
          r.collectionPoints[0].fields[0].notice = { en: 'Only for the reply.', de: 'Nur für die Antwort.' };
        }),
      );
    });
    it('rejects text for a locale that is not declared', () => {
      expectRule(mutated((r) => (r.purposes[0].title.fr = 'Essentiel')), 'locale/undeclared-text', '/purposes/0/title/fr');
    });
  });

  describe('purpose/invalid-retention', () => {
    it.each(['session', 'until-withdrawn', '1d', '30d', '30d-after-closed', '7d-after-account_deleted', '3y', '1y-after-closed'])('accepts "%s"', (retention) => {
      expectValid(mutated((r) => (r.purposes[0].retention = retention)));
    });
    it.each(['forever', '30', '30 days', '0d', '0y', '2w', '1.5y', '30d-after-', '30d-after', 'Session', ''])('rejects "%s"', (retention) => {
      expectRule(mutated((r) => (r.purposes[0].retention = retention)), 'purpose/invalid-retention', '/purposes/0/retention');
    });
  });

  describe('cookie/invalid-duration', () => {
    it.each(['session', '1d', '365d'])('accepts "%s"', (duration) => {
      expectValid(mutated((r) => (r.artefacts[0].duration = duration)));
    });
    it.each(['until-withdrawn', '30d-after-closed', '1 year', '0d', '12h'])('rejects "%s"', (duration) => {
      expectRule(mutated((r) => (r.artefacts[0].duration = duration)), 'cookie/invalid-duration', '/artefacts/0/duration');
    });
  });

  describe('artefact/invalid-pattern', () => {
    const withPattern = (index: number, field: string, pattern: string) =>
      mutated((r) => {
        delete r.artefacts[index][field];
        r.artefacts[index].pattern = pattern;
      });
    it('rejects an invalid RegExp on a cookie', () => {
      expectRule(withPattern(0, 'name', '^_ga_('), 'artefact/invalid-pattern', '/artefacts/0/pattern');
    });
    it('rejects an invalid RegExp on a storage key', () => {
      expectRule(withPattern(2, 'key', '[a-'), 'artefact/invalid-pattern', '/artefacts/2/pattern');
    });
    it('accepts valid RegExp sources', () => {
      expectValid(withPattern(0, 'name', '^_ga(_.+)?$'));
      expectValid(withPattern(2, 'key', '^draft:\\d+$'));
    });
  });

  describe('purpose/vague-text', () => {
    const describeAnalytics = (locale: 'en' | 'de', text: string) =>
      mutated((r) => (r.purposes[1].description[locale] = text));

    it.each([
      'Analytics',
      'analytics.',
      'Improving user experience',
      'We use this to improve the user experience.',
      'Marketing purposes',
      'For marketing purposes.',
      'To improve our services',
      'We use cookies in order to improve our services.',
    ])('rejects the English description "%s"', (text) => {
      expectRule(describeAnalytics('en', text), 'purpose/vague-text', '/purposes/1/description/en');
    });

    it.each([
      'Verbesserung der Nutzererfahrung',
      'Zur Verbesserung der Nutzererfahrung.',
      'Marketingzwecke',
      'Analyse',
      'Um unsere Dienste zu verbessern.',
    ])('rejects the German description "%s"', (text) => {
      expectRule(describeAnalytics('de', text), 'purpose/vague-text', '/purposes/1/description/de');
    });

    it.each([
      'Privacy-friendly analytics: counts page views without cookies to see which guides are read.',
      'Analytics of page views and referrers, so we know which trip guides to keep up to date.',
      'Sends our monthly marketing newsletter to the email address you entered.',
      'Remembers the last trip you opened to improve your experience when you return.',
    ])('accepts the specific description "%s"', (text) => {
      expectValid(describeAnalytics('en', text));
    });

    it('does not apply to non-consent purposes', () => {
      expectValid(mutated((r) => (r.purposes[0].description.en = 'Analytics')));
    });

    it('names the offending stock phrase', () => {
      const errors = errorsOf(validateRegistry(describeAnalytics('en', 'For marketing purposes.')));
      expect(errors[0]?.message).toContain('"marketing purposes"');
    });
  });

  describe('controller statements', () => {
    it('requires a statement about the data protection officer, and says what to write', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.controller.dpo)));
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ rule: 'controller/dpo-not-stated', path: '/controller' });
      expect(errors[0]?.message).toContain('dpo: false');
    });
    it('accepts a named officer, and rejects "true" or an officer without contact', () => {
      expectValid(mutated((r) => (r.controller.dpo = { name: 'D. Officer', contact: 'dpo@example.org' })));
      expectRule(mutated((r) => (r.controller.dpo = true)), 'schema/format', '/controller/dpo');
      expectRule(mutated((r) => (r.controller.dpo = { name: 'D. Officer' })), 'schema/format', '/controller/dpo');
    });
    it('requires a supervisory authority', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.controller.supervisoryAuthority)));
      expect(errors.map((error) => error.rule)).toEqual(['controller/missing-supervisory-authority']);
      expect(errors[0]?.message).toContain('supervisoryAuthority: { name:');
    });
    it('accepts a registry with or without an EU representative', () => {
      expectValid(mutated((r) => (r.controller.euRepresentative = { name: 'Rep BV', contact: 'rep@example.org', address: 'Amsterdam' })));
      expectRule(mutated((r) => (r.controller.euRepresentative = { name: 'Rep BV' })), 'schema/required', '/controller/euRepresentative/contact');
    });
  });

  describe('purpose statements', () => {
    it('requires the legitimate interest of a purpose based on it, and only there', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.purposes[0].legitimateInterest)));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['purpose/missing-legitimate-interest', '/purposes/0']]);
      expect(errors[0]?.message).toContain('"legitimateInterest" with one text per locale [en, de]');
      expectRule(mutated((r) => (r.purposes[1].legitimateInterest = { en: 'x', de: 'y' })), 'purpose/legitimate-interest-on-other-basis', '/purposes/1/legitimateInterest');
      expectRule(mutated((r) => delete r.purposes[0].legitimateInterest.de), 'locale/missing-text', '/purposes/0/legitimateInterest');
    });
    it('requires a deliberate statement on automated decision-making', () => {
      expectRule(mutated((r) => delete r.purposes[1].automatedDecisionMaking), 'purpose/adm-not-stated', '/purposes/1');
      expectRule(mutated((r) => (r.purposes[1].automatedDecisionMaking = true)), 'schema/format', '/purposes/1/automatedDecisionMaking');
      const adm = { logic: { en: 'A score.', de: 'Ein Score.' }, consequences: { en: 'Refusal.', de: 'Ablehnung.' } };
      expectValid(mutated((r) => (r.purposes[1].automatedDecisionMaking = adm)));
      expectRule(mutated((r) => (r.purposes[1].automatedDecisionMaking = { ...adm, logic: { en: 'A score.' } })), 'locale/missing-text', '/purposes/1/automatedDecisionMaking/logic');
    });
    it('requires at least one category of data subjects', () => {
      expectRule(mutated((r) => delete r.purposes[1].dataSubjects), 'purpose/missing-data-subjects', '/purposes/1');
      expectRule(mutated((r) => (r.purposes[1].dataSubjects = [])), 'schema/format', '/purposes/1/dataSubjects');
    });
    it('resolves the processors a purpose lists', () => {
      expectRule(mutated((r) => r.purposes[1].processors = ['nobody']), 'purpose/unknown-processor', '/purposes/1/processors/0');
      expectValid(mutated((r) => (r.purposes[1].processors = [])));
    });
  });

  describe('glossaries', () => {
    const categories = { consent_choices: { title: { en: 'Choices', de: 'Auswahl' } }, usage_events: { title: { en: 'Usage', de: 'Nutzung' }, special: false } };
    it('resolves data categories against the map once it exists', () => {
      expectValid(mutated((r) => (r.dataCategories = categories)));
      const errors = errorsOf(validateRegistry(mutated((r) => (r.dataCategories = { consent_choices: categories.consent_choices }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['purpose/unknown-data-category', '/purposes/1/dataCategories/0']]);
      expect(errors[0]?.message).toContain('use one of: consent_choices');
    });
    it('resolves data subject categories and retention events the same way', () => {
      expectValid(mutated((r) => (r.dataSubjectCategories = { visitors: { title: { en: 'Visitors', de: 'Besucher' } } })));
      expectRule(mutated((r) => (r.dataSubjectCategories = {})), 'purpose/unknown-data-subject', '/purposes/0/dataSubjects/0');
      expectRule(mutated((r) => { r.purposes[0].retention = '30d-after-closed'; r.retentionEvents = { opened: { en: 'x', de: 'y' } }; }), 'purpose/unknown-retention-event', '/purposes/0/retention');
      expectValid(mutated((r) => { r.purposes[0].retention = '30d-after-closed'; r.retentionEvents = { closed: { en: 'x', de: 'y' } }; }));
      expectValid(mutated((r) => (r.purposes[0].retention = '30d-after-closed')));
    });
    it('checks the locales of glossary texts and of the security measures', () => {
      expectRule(mutated((r) => (r.dataCategories = { ...categories, usage_events: { title: { en: 'Usage' } } })), 'locale/missing-text', '/dataCategories/usage_events/title');
      expectRule(mutated((r) => (r.retentionEvents = { closed: { en: 'x' } })), 'locale/missing-text', '/retentionEvents/closed');
      expectRule(mutated((r) => (r.securityMeasures = { en: 'TLS.' })), 'locale/missing-text', '/securityMeasures');
      expectRule(mutated((r) => (r.dataCategories = { 'Bad Id': categories.usage_events })), 'schema/id-format', '/dataCategories/Bad Id');
    });
  });

  describe('processors', () => {
    it('accepts a role and rejects an unknown one', () => {
      expectValid(mutated((r) => (r.processors[0].role = 'joint_controller')));
      expectRule(mutated((r) => (r.processors[0].role = 'vendor')), 'schema/enum', '/processors/0/role');
    });
    it('rejects a processor that nothing refers to', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.purposes[0].processors = []))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['processor/unreferenced', '/processors/1']]);
      expect(errors[0]?.message).toContain('add it to "processors" of the purposes');
    });
  });

  describe('storage duration', () => {
    it.each(['persistent', '30d'])('accepts %j', (duration) => expectValid(mutated((r) => (r.artefacts[2].duration = duration))));
    it.each(['session', 'forever', '0d'])('rejects %j', (duration) => expectRule(mutated((r) => (r.artefacts[2].duration = duration)), 'storage/invalid-duration', '/artefacts/2/duration'));
  });

  describe('collection points', () => {
    it('requires every field to say whether it must be provided', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.collectionPoints[0].fields[0].provision)));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['collection-field/missing-provision', '/collectionPoints/0/fields/0']]);
      expect(errors[0]?.message).toContain('provision: voluntary');
    });
    it('requires the consequence of not providing a statutory or contractual field', () => {
      expectRule(mutated((r) => (r.collectionPoints[0].fields[0].provision = 'contractual')), 'collection-field/missing-consequence', '/collectionPoints/0/fields/0');
      expectValid(mutated((r) => Object.assign(r.collectionPoints[0].fields[0], { provision: 'statutory', consequence: { en: 'No invoice.', de: 'Keine Rechnung.' } })));
      expectRule(mutated((r) => (r.collectionPoints[0].fields[0].provision = 'optional')), 'schema/enum', '/collectionPoints/0/fields/0/provision');
    });
    it('checks the locales of the title', () => {
      expectValid(mutated((r) => (r.collectionPoints[0].title = { en: 'Contact', de: 'Kontakt' })));
      expectRule(mutated((r) => (r.collectionPoints[0].title = { en: 'Contact' })), 'locale/missing-text', '/collectionPoints/0/title');
    });
  });

  describe('stylesheets, fonts and media', () => {
    const font = { id: 'brand_font', kind: 'font', src: 'https://fonts.example/brand.woff2', processor: 'cloudflare', purposes: ['essential'] };
    it.each(['stylesheet', 'font', 'media'])('accepts a third-party %s with a processor and a non-consent purpose', (kind) => {
      expectValid(mutated((r) => r.artefacts.push({ ...font, kind })));
    });
    it.each(['stylesheet', 'font', 'media'])('requires a processor for a third-party %s', (kind) => {
      expectRule(mutated((r) => r.artefacts.push({ ...font, kind, processor: undefined })), 'artefact/third-party-without-processor', '/artefacts/3');
    });
    it('rejects a consent purpose, which nothing could enforce, and says what to do instead', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => r.artefacts.push({ ...font, purposes: ['analytics', 'essential'] }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['artefact/consent-not-enforceable', '/artefacts/3/purposes']]);
      expect(errors[0]?.message).toContain('Host the file yourself');
    });
    it('needs src, and only http(s)', () => {
      expectRule(mutated((r) => r.artefacts.push({ ...font, src: undefined })), 'schema/required', '/artefacts/3/src');
      expectRule(mutated((r) => r.artefacts.push({ ...font, src: 'data:font/woff2;base64,AAAA' })), 'artefact/unsupported-url', '/artefacts/3/src');
    });
  });

  describe('csp', () => {
    const allow = (directive: string, sources: string[], reason = 'The legacy chat widget injects inline styles.') => ({ allow: [{ directive, sources, reason }] });
    it('accepts a loosening with a reason', () => {
      expectValid(mutated((r) => (r.csp = allow('style-src', ["'unsafe-inline'"]))));
      expectValid(mutated((r) => (r.csp = allow('img-src', ['data:', 'https://images.example', '*.cdn.example:8443', "'sha256-n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg='"]))));
      expectValid(mutated((r) => (r.csp = { reportOnly: true, reportUri: '/csp-reports', reportTo: 'csp', upgradeInsecureRequests: false })));
    });
    it('requires the reason', () => {
      expectRule(mutated((r) => (r.csp = { allow: [{ directive: 'style-src', sources: ["'unsafe-inline'"] }] })), 'schema/required', '/csp/allow/0/reason');
      expectRule(mutated((r) => (r.csp = allow('style-src', ["'unsafe-inline'"], ''))), 'schema/format', '/csp/allow/0/reason');
    });
    it('rejects a directive consent-kit does not generate', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.csp = allow('style-source', ["'unsafe-inline'"])))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['csp/unknown-directive', '/csp/allow/0/directive']]);
      expect(errors[0]?.message).toContain('style-src');
    });
    it.each(["unsafe-inline", "'unsafe-inlin'", "https://a.example; script-src *", 'a b', "'self' data:", 'https://', 'javascript:alert(1)'])('rejects the malformed source %j', (source) => {
      expectRule(mutated((r) => (r.csp = allow('style-src', [source]))), 'csp/invalid-source', '/csp/allow/0/sources/0');
    });
    it("rejects 'none' and a source that is allowed twice", () => {
      expectRule(mutated((r) => (r.csp = allow('object-src', ["'none'"]))), 'csp/redundant-source', '/csp/allow/0/sources/0');
      expectRule(
        mutated((r) => (r.csp = { allow: [...allow('img-src', ['data:']).allow, ...allow('img-src', ['data:'], 'Another reason for the same thing.').allow] })),
        'csp/redundant-source',
        '/csp/allow/1/sources/0',
      );
    });
    it('requires a third-party report endpoint to be a declared endpoint artefact', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.csp = { reportUri: 'https://reports.example/csp' }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['csp/undeclared-report-endpoint', '/csp/reportUri']]);
      expect(errors[0]?.message).toContain('kind: endpoint');
      expectValid(
        mutated((r) => {
          r.csp = { reportUri: 'https://reports.example/csp' };
          r.artefacts.push({ id: 'csp_reports', kind: 'endpoint', url: 'https://reports.example', processor: 'cloudflare', purposes: ['essential'] });
        }),
      );
      expectRule(mutated((r) => (r.csp = { reportUri: 'ftp://reports.example/csp' })), 'csp/invalid-report-uri', '/csp/reportUri');
      expectRule(mutated((r) => (r.csp = { reportUri: 'https://a.example/x; script-src *' })), 'csp/invalid-report-uri', '/csp/reportUri');
    });
    it.each([
      ['/\\evil.example/r', 'a backslash, which browsers read as "/"'],
      ['\\/evil.example/r', 'a leading backslash'],
      ['/\t/evil.example/r', 'a tab, which browsers strip'],
      ['/csp\n//evil.example/r', 'an embedded newline'],
      ['/csp reports', 'a space'],
      ['csp-reports', 'a path relative to the page'],
    ])('rejects the report URI %j (%s)', (uri) => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.csp = { reportUri: uri }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['csp/invalid-report-uri', '/csp/reportUri']]);
    });
    it('treats a protocol-relative report URI as the third party it is', () => {
      expectRule(mutated((r) => (r.csp = { reportUri: '//evil.example/r' })), 'csp/undeclared-report-endpoint', '/csp/reportUri');
      expectRule(mutated((r) => (r.csp = { reportUri: 'https://consent-kit-site.invalid/r' })), 'csp/undeclared-report-endpoint', '/csp/reportUri');
      expectValid(mutated((r) => (r.csp = { reportUri: '/csp-reports?site=1' })));
    });
    it('matches the report URI against a declared endpoint by whole path segments', () => {
      const withEndpoint = (url: string, uri: string) =>
        mutated((r) => {
          r.csp = { reportUri: uri };
          r.artefacts.push({ id: 'csp_reports', kind: 'endpoint', url, processor: 'cloudflare', purposes: ['essential'] });
        });
      expectValid(withEndpoint('https://reports.example/collect', 'https://reports.example/collect'));
      expectValid(withEndpoint('https://reports.example/collect', 'https://reports.example/collect/x'));
      expectValid(withEndpoint('https://reports.example/collect', 'https://reports.example/collect?x=1'));
      expectValid(withEndpoint('https://reports.example/collect/', 'https://reports.example/collect/x'));
      expectValid(withEndpoint('https://reports.example', 'https://reports.example/anything'));
      expectRule(withEndpoint('https://reports.example/collect', 'https://reports.example/collector'), 'csp/undeclared-report-endpoint', '/csp/reportUri');
      expectRule(withEndpoint('https://reports.example/collect', 'https://reports.example/collect-evil'), 'csp/undeclared-report-endpoint', '/csp/reportUri');
      expectRule(withEndpoint('https://reports.example/collect/', 'https://reports.example/collect'), 'csp/undeclared-report-endpoint', '/csp/reportUri');
    });
    it('rejects unknown keys and a malformed group name', () => {
      expectRule(mutated((r) => (r.csp = { off: true })), 'schema/unknown-property', '/csp/off');
      expectRule(mutated((r) => (r.csp = { reportTo: 'csp group' })), 'schema/format', '/csp/reportTo');
    });
  });

  describe('receipts', () => {
    const thirdParty = (url: string, purposes = ['essential']) => ({ id: 'receipt_api', kind: 'endpoint', url, processor: 'cloudflare', purposes });
    it('requires a receipts section once a purpose asks for consent, and says what to write', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => delete r.receipts)));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['receipts/not-stated', '']]);
      expect(errors[0]?.message).toContain('receipts: { endpoint: /consent-receipts }');
      expect(errors[0]?.message).toContain('optOut: { reason:');
    });
    it('does not ask for receipts when no purpose is based on consent', () => {
      expectValid(
        mutated((r) => {
          delete r.receipts;
          r.purposes = r.purposes.filter((purpose: { basis: string }) => purpose.basis !== 'consent');
          r.artefacts = r.artefacts.filter((artefact: { id: string }) => artefact.id !== 'plausible_script');
          r.processors = r.processors.filter((processor: { id: string }) => processor.id !== 'plausible');
        }),
      );
    });
    it('accepts a site-relative endpoint, and an https one that a non-consent endpoint artefact declares', () => {
      expectValid(mutated((r) => (r.receipts = { endpoint: '/consent-receipts' })));
      expectValid(
        mutated((r) => {
          r.receipts = { endpoint: 'https://receipts.example/v1/consent' };
          r.artefacts.push(thirdParty('https://receipts.example/v1'));
        }),
      );
    });
    it('accepts an opt-out that gives a reason', () => {
      expectValid(mutated((r) => (r.receipts = { optOut: { reason: 'Receipts are kept by the CMS of the parent site (ticket PRIV-12).' } })));
    });
    it('requires exactly one of endpoint and optOut', () => {
      const both = errorsOf(validateRegistry(mutated((r) => (r.receipts = { endpoint: '/r', optOut: { reason: 'Kept elsewhere, see PRIV-12.' } }))));
      expect(both.map((error) => [error.rule, error.path])).toEqual([['schema/exactly-one-of', '/receipts']]);
      expect(both[0]?.message).toContain('"endpoint"');
      expect(both[0]?.message).toContain('"optOut"');
      expectRule(mutated((r) => (r.receipts = {})), 'schema/exactly-one-of', '/receipts');
      expectRule(mutated((r) => (r.receipts = false)), 'schema/type', '/receipts');
      expectRule(mutated((r) => (r.receipts = { endpoint: '/r', retries: 3 })), 'schema/unknown-property', '/receipts/retries');
    });
    it('requires a reason that says something', () => {
      expectRule(mutated((r) => (r.receipts = { optOut: {} })), 'schema/required', '/receipts/optOut/reason');
      expectRule(mutated((r) => (r.receipts = { optOut: { reason: '' } })), 'schema/format', '/receipts/optOut/reason');
      for (const reason of ['n/a', 'Not needed.', 'TODO', 'none', 'Nicht erforderlich', '-']) {
        const errors = errorsOf(validateRegistry(mutated((r) => (r.receipts = { optOut: { reason } }))));
        expect(errors.map((error) => [error.rule, error.path])).toEqual([['receipts/vague-reason', '/receipts/optOut/reason']]);
      }
    });
    it.each([
      ['http://receipts.example/consent', 'plain http'],
      ['ftp://receipts.example/consent', 'another scheme'],
      ['consent-receipts', 'a path relative to the page'],
      ['/\\evil.example/r', 'a backslash, which browsers read as "/"'],
      ['/receipts\n//evil.example', 'an embedded newline'],
    ])('rejects the endpoint %j (%s)', (endpoint) => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.receipts = { endpoint }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['receipts/invalid-endpoint', '/receipts/endpoint']]);
    });
    it('requires a third-party endpoint to be a declared endpoint artefact, matched by whole path segments', () => {
      const errors = errorsOf(validateRegistry(mutated((r) => (r.receipts = { endpoint: 'https://receipts.example/consent' }))));
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['receipts/undeclared-endpoint', '/receipts/endpoint']]);
      expect(errors[0]?.message).toContain('kind: endpoint');
      const withEndpoint = (url: string, endpoint: string) =>
        mutated((r) => {
          r.receipts = { endpoint };
          r.artefacts.push(thirdParty(url));
        });
      expectValid(withEndpoint('https://receipts.example', 'https://receipts.example/consent'));
      expectValid(withEndpoint('https://receipts.example/consent', 'https://receipts.example/consent/v1'));
      expectRule(withEndpoint('https://receipts.example/consent', 'https://receipts.example/consenter'), 'receipts/undeclared-endpoint', '/receipts/endpoint');
      expectRule(withEndpoint('https://receipts.example/consent/', 'https://receipts.example/consent'), 'receipts/undeclared-endpoint', '/receipts/endpoint');
      expectRule(withEndpoint('https://other.example', 'https://receipts.example/consent'), 'receipts/undeclared-endpoint', '/receipts/endpoint');
      // Protocol-relative is a third party too, decided by parsing.
      expectRule(mutated((r) => (r.receipts = { endpoint: '//receipts.example/consent' })), 'receipts/undeclared-endpoint', '/receipts/endpoint');
    });
    it('requires the declaring endpoint artefact to need no consent: a rejection is recorded too', () => {
      const errors = errorsOf(
        validateRegistry(
          mutated((r) => {
            r.receipts = { endpoint: 'https://receipts.example/consent' };
            r.artefacts.push(thirdParty('https://receipts.example', ['analytics']));
          }),
        ),
      );
      expect(errors.map((error) => [error.rule, error.path])).toEqual([['receipts/endpoint-needs-consent', '/receipts/endpoint']]);
      expect(errors[0]?.message).toContain('receipt_api');
      expectValid(
        mutated((r) => {
          r.receipts = { endpoint: 'https://receipts.example/consent' };
          r.artefacts.push(thirdParty('https://receipts.example', ['analytics']), { ...thirdParty('https://receipts.example/consent'), id: 'receipt_api_2' });
        }),
      );
    });
  });

  it('reports every semantic problem in one pass', () => {
    const errors = errorsOf(
      validateRegistry(
        mutated((r) => {
          r.defaultLocale = 'fr';
          r.purposes[1].default = 'granted';
          r.artefacts[1].processor = 'nobody';
        }),
      ),
    );
    expect(errors.map((error) => error.rule).sort()).toEqual([
      'artefact/unknown-processor',
      'locale/default-not-declared',
      'purpose/consent-default-not-denied',
    ]);
  });
});

describe('parseRegistry', () => {
  it('parses and validates the vacation-planner fixture', () => {
    const result = parseRegistry(fixtureYaml);
    expect(result.ok ? [] : result.errors).toEqual([]);
    if (!result.ok) return;
    expect(result.registry.locales).toEqual(['en', 'de']);
    expect(result.registry.purposes.map((purpose) => purpose.id)).toContain('analytics');
  });

  it('reports YAML syntax errors without throwing', () => {
    const errors = errorsOf(parseRegistry('version: 1\ncontroller: [unclosed\n'));
    expect(errors[0]).toMatchObject({ rule: 'yaml/syntax', path: '' });
    expect(errors[0]?.line).toBeGreaterThan(0);
  });

  it.each(['', '# just a comment\n', '42', '- a\n- b\n'])('rejects the non-registry document %j', (text) => {
    expect(parseRegistry(text).ok).toBe(false);
  });

  it('keeps two-letter country codes such as NO as strings', () => {
    const result = parseRegistry(fixtureYaml.replace('country: EE', 'country: NO'));
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('adds the source position of the offending value', () => {
    const text = fixtureYaml.replace('retention: 30d-after-closed', 'retention: a month');
    const errors = errorsOf(parseRegistry(text));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ rule: 'purpose/invalid-retention', path: '/purposes/3/retention' });
    expect(text.split('\n')[errors[0]!.line! - 1]).toContain('retention: a month');
  });

  it('points at the parent when the offending field is missing', () => {
    const text = fixtureYaml.replace('    processor: plausible\n    purposes: [analytics]\n\n  - id: plausible_events', '    purposes: [analytics]\n\n  - id: plausible_events');
    const errors = errorsOf(parseRegistry(text));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ rule: 'artefact/third-party-without-processor', path: '/artefacts/1' });
    expect(text.split('\n')[errors[0]!.line! - 1]).toContain('id: plausible_script');
  });
});

describe('registry.schema.json', () => {
  it('is in sync with the exported schema object', () => {
    expect(JSON.parse(read('../registry.schema.json'))).toEqual(registrySchema);
  });
});

describe('robustness', () => {
  it('never throws, whatever the input', () => {
    fc.assert(
      fc.property(fc.anything(), (input) => {
        const result = validateRegistry(input);
        expect(result.ok || result.errors.length > 0).toBe(true);
      }),
    );
  });

  it('never throws for arbitrary text', () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(typeof parseRegistry(text).ok).toBe('boolean');
      }),
    );
  });

  it('never throws when any value in a valid registry is replaced', () => {
    const fixture = parse(fixtureYaml) as unknown;
    const paths = leafAndBranchPaths(fixture);
    fc.assert(
      fc.property(fc.constantFrom(...paths), fc.anything(), (path, replacement) => {
        const input = structuredClone(fixture);
        setAt(input, path, replacement);
        const result = validateRegistry(input);
        expect(result.ok || result.errors.every((error) => error.rule in RULES)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

function leafAndBranchPaths(value: unknown, prefix: (string | number)[] = []): (string | number)[][] {
  if (typeof value !== 'object' || value === null) return [prefix];
  const entries: [string | number, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [index, item])
    : Object.entries(value);
  return [...(prefix.length > 0 ? [prefix] : []), ...entries.flatMap(([key, item]) => leafAndBranchPaths(item, [...prefix, key]))];
}

function setAt(root: unknown, path: (string | number)[], replacement: unknown) {
  let target = root as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
  target[path[path.length - 1]!] = replacement;
}

describe('presets', () => {
  const presetUse = { use: 'plausible', version: 1, purpose: 'analytics' };

  it('accepts a presets list in the schema, but cannot validate one without a catalogue', () => {
    const result = validateRegistry({ ...valid(), presets: [presetUse] });
    expect(errorsOf(result)).toMatchObject([{ rule: 'preset/unresolved', path: '/presets' }]);
  });

  it('treats an empty presets list as a plain registry', () => {
    const result = validateRegistry({ ...valid(), presets: [] });
    expect(result.ok && result.registry).toEqual(valid());
  });

  it('checks the shape of a presets entry', () => {
    const rulesFor = (entry: unknown) => errorsOf(validateRegistry({ ...valid(), presets: [entry] })).map((error) => [error.rule, error.path]);
    expect(rulesFor({ version: 1 })).toEqual([['schema/required', '/presets/0/use']]);
    expect(rulesFor({ ...presetUse, use: 'Plausible' })).toEqual([['schema/id-format', '/presets/0/use']]);
    expect(rulesFor({ ...presetUse, version: 1.5 })).toEqual([['schema/type', '/presets/0/version']]);
    expect(rulesFor({ ...presetUse, override: {} })).toEqual([['schema/unknown-property', '/presets/0/override']]);
    expect(rulesFor({ ...presetUse, overrides: { artefact: {} } })).toEqual([['schema/unknown-property', '/presets/0/overrides/artefact']]);
    expect(rulesFor({ ...presetUse, ids: { plausible: 'Not An Id' } })).toEqual([['schema/id-format', '/presets/0/ids/plausible']]);
  });

  it('never throws for arbitrary presets entries, with or without a catalogue', () => {
    fc.assert(
      fc.property(fc.anything(), (entry) => {
        for (const options of [{}, { presets: [] }]) {
          const result = validateRegistry({ ...valid(), presets: [entry] }, options);
          expect(result.ok || result.errors.every((error) => error.rule in RULES)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('URL helpers', () => {
  it('isAbsoluteUrl decides by parsing', () => {
    for (const url of ['https://a.example/x', '//a.example/x', 'HTTP://a.example']) expect(isAbsoluteUrl(url), url).toBe(true);
    for (const url of ['/x', '/x//y', '/\\a.example/x', 'x/y', 'data:text/plain,x', '']) expect(isAbsoluteUrl(url), url).toBe(false);
  });

  it('pathCovers matches whole path segments', () => {
    expect(pathCovers('/collect', '/collect')).toBe(true);
    expect(pathCovers('/collect', '/collect/x')).toBe(true);
    expect(pathCovers('/collect', '/collector')).toBe(false);
    expect(pathCovers('/collect', '/collect-evil')).toBe(false);
    expect(pathCovers('/collect/', '/collect/x')).toBe(true);
    expect(pathCovers('/collect/', '/collect')).toBe(false);
    expect(pathCovers('/', '/anything/at/all')).toBe(true);
    expect(pathCovers('/js/app.js', '/js/app.js')).toBe(true);
    expect(pathCovers('/js/app.js', '/js/app.jsx')).toBe(false);
  });
});
