// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compile, cookieConsentConfig, guardManifest } from '@consent-kit/compiler';
import { diffRegistry, parseRegistry } from '@consent-kit/schema';
import { installGuard, type GuardHandle } from './index.ts';

/** The whole chain on the shared fixture: YAML → validated registry → compiled outputs → guard. */
const yaml = readFileSync(
  resolve(import.meta.dirname, '../../schema/fixtures/vacation-planner.registry.yaml'),
  'utf8',
);

function registry() {
  const result = parseRegistry(yaml);
  if (!result.ok) throw new Error(JSON.stringify(result.errors, null, 2));
  return result.registry;
}

describe('registry → compiler → guard', () => {
  let guard: GuardHandle | undefined;
  afterEach(() => {
    guard?.uninstall();
    guard = undefined;
    for (const part of document.cookie.split('; ')) {
      const name = part.split('=')[0];
      if (name) document.cookie = `${name}=; max-age=0; path=/`;
    }
  });

  it('compiles the fixture into every output file', () => {
    const files = compile(registry(), { revision: 1 });
    expect(Object.keys(files).sort()).toEqual([
      'cookieconsent.config.gen.ts',
      'csp.json',
      'guard-manifest.json',
      'policy.json',
      'registry.gen.ts',
    ]);
    expect(files['csp.json']).toContain('https://plausible.io');
    expect(files['registry.gen.ts']).toContain('"plausible_script"');
  });

  it('reports no changes when the fixture is diffed against itself', () => {
    const diff = diffRegistry(registry(), registry());
    expect(diff.changes).toEqual([]);
    expect(diff.reconsentRequired).toBe(false);
  });

  it('lets the consent cookie through and blocks an undeclared one', () => {
    guard = installGuard({ manifest: guardManifest(registry()), mode: 'enforce' });
    document.cookie = 'cc_cookie=%7B%22categories%22%3A%5B%5D%7D; path=/';
    document.cookie = '_tracker=1; path=/';
    expect(document.cookie).toContain('cc_cookie=');
    expect(document.cookie).not.toContain('_tracker');
    expect(guard.observed.map((o) => [o.key, o.reason, o.outcome])).toEqual([
      ['cc_cookie', 'ok', 'allowed'],
      ['_tracker', 'undeclared', 'blocked'],
    ]);
  });

  it('gates the analytics script on the analytics category', () => {
    const manifest = guardManifest(registry());
    expect(manifest.scripts.find((s) => s.id === 'plausible_script')).toEqual({
      id: 'plausible_script',
      name: 'https://plausible.io/js/script.js',
      categories: ['analytics'],
      service: 'plausible',
    });
  });

  it('treats another file on a declared script origin as undeclared', async () => {
    document.cookie = `cc_cookie=${encodeURIComponent(JSON.stringify({ categories: ['analytics'], revision: 1, services: { analytics: ['plausible'] } }))}; path=/`;
    guard = installGuard({ manifest: guardManifest(registry()), mode: 'enforce' });
    const insert = async (src: string) => {
      const script = document.createElement('script');
      script.setAttribute('src', src);
      document.head.appendChild(script);
      await new Promise((r) => setTimeout(r, 0));
      const connected = script.isConnected;
      script.remove();
      return connected;
    };
    expect(await insert('https://plausible.io/js/script.js?v=2')).toBe(true);
    expect(await insert('https://plausible.io/js/other.js')).toBe(false);
    expect(guard.observed.map((o) => [o.key, o.artefact, o.reason, o.outcome])).toEqual([
      ['https://plausible.io/js/script.js', 'plausible_script', 'ok', 'allowed'],
      ['https://plausible.io/js/other.js', null, 'undeclared', 'blocked'],
    ]);
  });

  it('labels requests per declared endpoint path, not per origin', () => {
    const base = registry();
    base.artefacts.push({ id: 'plausible_health', kind: 'endpoint', url: 'https://plausible.io/api/health', purposes: ['essential'], processor: 'plausible' });
    const manifest = guardManifest(base);
    const events = manifest.endpoints.find((e) => e.name?.startsWith('https://plausible.io') && e.id !== 'plausible_health');
    expect(events?.categories).toEqual(['analytics']);
    const original = window.fetch;
    window.fetch = (() => Promise.resolve(new Response())) as typeof fetch;
    try {
      guard = installGuard({ manifest, mode: 'record', observeNetwork: true });
      void window.fetch(`${events?.name}`);
      void window.fetch('https://plausible.io/api/health');
      void window.fetch('https://plausible.io/somewhere/else');
      expect(guard.observed.filter((o) => o.kind === 'network').map((o) => [o.key, o.artefact, o.declared, o.missing])).toEqual([
        ['https://plausible.io', events?.id, true, ['analytics']],
        ['https://plausible.io', 'plausible_health', true, []],
        ['https://plausible.io', null, false, []],
      ]);
    } finally {
      guard?.uninstall();
      guard = undefined;
      window.fetch = original;
    }
  });

  it('blocks a Plausible artefact when analytics is accepted but the plausible service is switched off', async () => {
    const consent = (services: Record<string, string[]>) => {
      document.cookie = `cc_cookie=${encodeURIComponent(JSON.stringify({ categories: ['analytics'], revision: 1, services }))}; path=/`;
    };
    const insertPlausible = async () => {
      const script = document.createElement('script');
      script.setAttribute('src', 'https://plausible.io/js/script.js');
      document.head.appendChild(script);
      await new Promise((r) => setTimeout(r, 0));
      const connected = script.isConnected;
      script.remove();
      return connected;
    };
    // The banner really offers that toggle.
    const config = cookieConsentConfig(registry(), { revision: 1 });
    expect(Object.keys(config.categories.analytics?.services ?? {})).toContain('plausible');

    guard = installGuard({ manifest: guardManifest(registry()), mode: 'enforce' });
    consent({ analytics: [] });
    expect(await insertPlausible()).toBe(false);
    expect(guard.observed[guard.observed.length - 1]).toMatchObject({
      kind: 'script',
      artefact: 'plausible_script',
      reason: 'unconsented',
      outcome: 'blocked',
      missing: [],
      missingServices: [{ category: 'analytics', service: 'plausible' }],
    });

    consent({ analytics: ['plausible'] });
    expect(await insertPlausible()).toBe(true);
    expect(guard.observed[guard.observed.length - 1]).toMatchObject({ artefact: 'plausible_script', reason: 'ok', outcome: 'allowed' });
  });
});
