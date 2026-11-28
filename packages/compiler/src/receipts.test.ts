import { fileURLToPath } from 'node:url';
import type { Registry } from '@consent-kit/schema';
import { buildSync } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compile, contentSecurityPolicy, describeReceipts, policySnapshot, receiptManifest, receiptSettings, renderCookieConsentModule, cookieConsentConfig } from './index.ts';
import { fixtureRegistry } from './testing/fixture.ts';

const with_ = (edit: (registry: Registry) => void): Registry => {
  const registry = fixtureRegistry();
  edit(registry);
  return registry;
};
const MODULE = 'cookieconsent.config.gen.ts';
const OPT_OUT = { optOut: { reason: 'Receipts are kept by the parent site, ticket PRIV-12.' } };

describe('receiptSettings', () => {
  it('holds the endpoint, the policy hash, the revision and every consent purpose with its version', () => {
    const registry = fixtureRegistry();
    expect(receiptSettings(registry, { revision: 4 })).toEqual({
      endpoint: '/consent-receipts',
      policyHash: policySnapshot(registry).hash,
      revision: 4,
      purposes: { analytics: 2, marketing: 1 },
    });
  });

  it('is undefined for an opt-out and for a registry without receipts', () => {
    expect(receiptSettings(with_((r) => (r.receipts = OPT_OUT)), { revision: 1 })).toBeUndefined();
    expect(receiptSettings(with_((r) => delete r.receipts), { revision: 1 })).toBeUndefined();
  });
});

describe('the generated CookieConsent module', () => {
  it('imports the receipt runtime and installs it with the build settings', () => {
    const registry = fixtureRegistry();
    const source = compile(registry, { revision: 2 })[MODULE];
    expect(source).toContain("import { installConsentReceipts } from '@consent-kit/storage';");
    expect(source).toContain('export const consentReceipts = {');
    expect(source).toContain('endpoint: "/consent-receipts",');
    expect(source).toContain(`policyHash: "${policySnapshot(registry).hash}",`);
    expect(source).toContain('revision: 2,');
    expect(source).toContain('installConsentReceipts(consentReceipts);');
    // The config itself stays a plain literal: nothing for the site's own callbacks to replace.
    expect(source).not.toContain('onFirstConsent');
  });

  it('has no receipt code when the registry opts out or has nothing to record', () => {
    for (const registry of [with_((r) => (r.receipts = OPT_OUT)), with_((r) => delete r.receipts)]) {
      const source = compile(registry, { revision: 2 })[MODULE];
      expect(source).not.toContain('installConsentReceipts');
      expect(source).not.toContain('@consent-kit/storage');
    }
  });

  it('emits the same runtime call in a plain ES module', () => {
    const source = renderCookieConsentModule(cookieConsentConfig(fixtureRegistry(), { revision: 1 }), {
      typescript: false,
      receipts: receiptSettings(fixtureRegistry(), { revision: 1 }),
    });
    expect(source).not.toContain('import type');
    expect(source).toContain("import { installConsentReceipts } from '@consent-kit/storage';");
  });

  describe('bundled and run in a page', () => {
    // esbuild does not run under jsdom; Node's own EventTarget and CustomEvent stand in for the page.
    const page = new EventTarget();
    const sendBeacon = vi.fn((_url: string, _body: string) => true);
    const globals = ['window', 'navigator'] as const;
    const saved = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    beforeEach(() => {
      Object.defineProperty(globalThis, 'window', { value: page, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: { sendBeacon }, configurable: true });
    });
    afterEach(() => {
      globals.forEach((name, index) => {
        const descriptor = saved[index];
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete (globalThis as Record<string, unknown>)[name];
      });
    });

    it('POSTs one receipt per decision CookieConsent reports on its window events', () => {
      const registry = fixtureRegistry();
      const bundle = buildSync({
        stdin: { contents: compile(registry, { revision: 2 })[MODULE], loader: 'ts', resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
        bundle: true,
        write: false,
        format: 'iife',
        globalName: 'generated',
        platform: 'browser',
        alias: { '@consent-kit/storage': fileURLToPath(new URL('../../storage/src/index.ts', import.meta.url)) },
        logLevel: 'silent',
      }).outputFiles[0]?.text;
      // The bundle is esbuild's output for the module compiled just above, not outside input.
      new Function(bundle as string)();

      const cookie = { consentId: 'id-1', categories: ['necessary', 'marketing'] };
      page.dispatchEvent(new CustomEvent('cc:onFirstConsent', { detail: { cookie } }));
      // The site's own onChange callback is irrelevant: the runtime listens for CookieConsent's events.
      page.dispatchEvent(new CustomEvent('cc:onChange', { detail: { cookie: { ...cookie, categories: ['necessary', 'analytics'] } } }));

      expect(sendBeacon.mock.calls.map((call) => call[0])).toEqual(['/consent-receipts', '/consent-receipts']);
      const [first, change] = sendBeacon.mock.calls.map((call) => JSON.parse(call[1]) as Record<string, unknown>);
      expect(first).toEqual({
        consentId: 'id-1',
        event: 'first',
        accepted: [{ purpose: 'marketing', version: 1 }],
        rejected: [{ purpose: 'analytics', version: 2 }],
        policyHash: policySnapshot(registry).hash,
        revision: 2,
        timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      });
      expect(change).toMatchObject({ event: 'change', accepted: [{ purpose: 'analytics', version: 2 }], rejected: [{ purpose: 'marketing', version: 1 }] });
    });
  });
});

describe('the Content-Security-Policy', () => {
  it('admits the origin of a third-party receipt endpoint in connect-src, by itself', () => {
    // No artefact declares it here (the validator would insist); the policy admits it anyway.
    const csp = contentSecurityPolicy(with_((r) => (r.receipts = { endpoint: 'https://receipts.example/v1/consent' })));
    expect(csp.directives['connect-src']).toEqual(["'self'", 'https://plausible.io', 'https://receipts.example']);
  });

  it('lists an origin that an endpoint artefact also declares once, and needs nothing for a site-relative endpoint', () => {
    const declared = with_((r) => {
      r.receipts = { endpoint: 'https://plausible.io/receipts' };
    });
    expect(contentSecurityPolicy(declared).directives['connect-src']).toEqual(["'self'", 'https://plausible.io']);
    expect(contentSecurityPolicy(fixtureRegistry()).directives['connect-src']).toEqual(["'self'", 'https://plausible.io']);
  });
});

describe('describeReceipts', () => {
  it('names the endpoint, or says loudly that no receipts are kept, with the reason', () => {
    expect(describeReceipts(fixtureRegistry())).toBe('Consent receipts: one per decision, POSTed to /consent-receipts.');
    const line = describeReceipts(with_((r) => (r.receipts = OPT_OUT)));
    expect(line).toMatch(/^Consent receipts: NOT KEPT\./);
    expect(line).toContain('Reason given: Receipts are kept by the parent site, ticket PRIV-12.');
    expect(describeReceipts(with_((r) => delete r.receipts))).toBeUndefined();
  });
});

describe('receiptManifest', () => {
  const released = (edit: (registry: Registry) => void, revision = 1) => {
    const registry = with_(edit);
    return { registry, policyHash: policySnapshot(registry).hash, revision };
  };

  it('describes the policy of the build: hash, revision, consent purposes with versions and the other purpose ids', () => {
    const registry = fixtureRegistry();
    expect(receiptManifest(registry, { revision: 3 })).toEqual({
      manifestVersion: 1,
      endpoint: '/consent-receipts',
      policies: [
        {
          policyHash: policySnapshot(registry).hash,
          revision: 3,
          consentPurposes: { analytics: 2, marketing: 1 },
          otherPurposes: ['essential'],
        },
      ],
    });
  });

  it('also accepts the released policy while the registry has unreleased changes, after the current one', () => {
    const registry = fixtureRegistry();
    const old = released((r) => ((r.purposes[1] as { version: number }).version = 1), 2);
    const manifest = receiptManifest(registry, { revision: 3, released: old });
    expect(manifest?.policies.map((policy) => [policy.policyHash, policy.revision, policy.consentPurposes])).toEqual([
      [policySnapshot(registry).hash, 3, { analytics: 2, marketing: 1 }],
      [old.policyHash, 2, { analytics: 1, marketing: 1 }],
    ]);
  });

  it('lists a policy once when the registry is the released one', () => {
    const registry = fixtureRegistry();
    const same = { registry, policyHash: policySnapshot(registry).hash, revision: 3 };
    expect(receiptManifest(registry, { revision: 3, released: same })?.policies).toHaveLength(1);
  });

  it('leaves out a released policy that sent no receipts', () => {
    const old = released((r) => {
      r.receipts = OPT_OUT;
      (r.purposes[1] as { version: number }).version = 1;
    });
    expect(receiptManifest(fixtureRegistry(), { revision: 2, released: old })?.policies).toHaveLength(1);
    const unstated = released((r) => {
      delete r.receipts;
      (r.purposes[1] as { version: number }).version = 1;
    });
    expect(receiptManifest(fixtureRegistry(), { revision: 2, released: unstated })?.policies).toHaveLength(1);
  });

  it('is undefined when the registry declares no endpoint', () => {
    expect(receiptManifest(with_((r) => (r.receipts = OPT_OUT)), { revision: 1 })).toBeUndefined();
    expect(receiptManifest(with_((r) => delete r.receipts), { revision: 1 })).toBeUndefined();
  });

  it('agrees with what the generated CookieConsent module sends', () => {
    const registry = fixtureRegistry();
    const settings = receiptSettings(registry, { revision: 5 });
    const [policy] = receiptManifest(registry, { revision: 5 })?.policies ?? [];
    expect(policy).toMatchObject({ policyHash: settings?.policyHash, revision: settings?.revision, consentPurposes: settings?.purposes });
  });
});
