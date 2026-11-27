/** The acme-analytics preset's fixture, run offline against the example site's fake vendor server. */
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acmeAnalytics } from '@consent-kit/presets';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startVendorServer } from '../../../examples/static-site/src/server.ts';
import { runPresetFixture } from './preset-fixture.ts';
import { edit } from './testing/example-site.ts';

const TIMEOUT = 60_000;
const vendorFiles = fileURLToPath(new URL('../../../examples/static-site/vendor/', import.meta.url));

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
}, TIMEOUT);
afterAll(async () => {
  await browser?.close();
});

/** Serves a (possibly changed) copy of the fake vendor and runs the fixture against it. */
async function run(change?: (vendorDir: string) => void) {
  const work = mkdtempSync(join(tmpdir(), 'consent-kit-preset-'));
  cpSync(vendorFiles, work, { recursive: true });
  change?.(work);
  const vendor = await startVendorServer({ root: work, port: 0 });
  try {
    return { result: await runPresetFixture(acmeAnalytics, { with: { origin: vendor.origin }, browser }), hits: vendor.hits };
  } finally {
    await vendor.close();
    rmSync(work, { recursive: true, force: true });
  }
}

describe('the acme-analytics preset fixture, offline', () => {
  it('observes exactly what the preset declares', async () => {
    const { result, hits } = await run();
    expect(result).toEqual({
      ok: true,
      preset: 'acme-analytics',
      version: '1.0.0',
      against: 'offline',
      observed: ['acme_script', 'acme_id', 'acme_last_page', 'acme_collect'],
      missing: [],
      undeclared: [],
      attributeDrift: [],
    });
    expect(hits).toEqual(expect.arrayContaining(['GET /analytics.js', 'POST /collect']));
  }, TIMEOUT);

  it('reports a new cookie, a new origin and a longer lifetime when the vendor changes its tag', async () => {
    const { result } = await run((vendorDir) =>
      edit(join(vendorDir, 'analytics.js'), (source) =>
        source
          .replace('var COOKIE_DAYS = 90;', 'var COOKIE_DAYS = 365;')
          .replace("var payload", "document.cookie = '_acme_session=1; Path=/; SameSite=Lax';\n  new Image().src = 'http://127.0.0.1:9/pixel.gif';\n  var payload"),
      ),
    );
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.undeclared.map((finding) => `${finding.kind} ${finding.key}`).sort()).toEqual(['cookie _acme_session', 'request http://127.0.0.1:9/pixel.gif']);
    expect(result.undeclared.find((finding) => finding.kind === 'cookie')?.registryEntry).toContain('name: "_acme_session"');
    expect(result.attributeDrift.map((finding) => finding.artefact)).toEqual(['acme_id']);
  }, TIMEOUT);

  it('reports a declared artefact the tag no longer produces', async () => {
    const { result } = await run((vendorDir) => edit(join(vendorDir, 'analytics.js'), (source) => source.replace("localStorage.setItem('acme_last_page', location.pathname);", '')));
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(['acme_last_page']);
  }, TIMEOUT);
});
