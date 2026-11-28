/**
 * The example Worker (examples/cloudflare-receipts) in the real Workers runtime: wrangler
 * applies the shipped migration to a local D1 database, `unstable_dev` runs the Worker in
 * workerd against it, and Chromium sends receipts with the browser-side code the generated
 * CookieConsent module installs (@consent-kit/storage). The stored rows are then read back
 * through D1 itself. Nothing here talks to Cloudflare: every binding is local.
 */
import { createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildSync } from 'esbuild';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy, unstable_dev, type Unstable_DevWorker } from 'wrangler';

const root = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const EXAMPLE = root('examples/cloudflare-receipts');
const CONFIG = join(EXAMPLE, 'wrangler.toml');
const KEY = 'an example key, at least 32 bytes long, for tests only';
// Asynchronous on purpose: a synchronous child process blocks the test worker's event loop,
// and under load vitest's own messages to the worker then time out.
const run = promisify(execFile);
const QUIET = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' };

interface Manifest {
  endpoint: string;
  policies: { policyHash: string; revision: number; consentPurposes: Record<string, number> }[];
}
interface Row {
  [column: string]: unknown;
}

let persist: string;
let worker: Unstable_DevWorker | undefined;
let origin: string;
let browser: Browser | undefined;
let manifest: Manifest;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** The receipts stored so far, read through a D1 binding of the same local database. */
async function storedRows(): Promise<Row[]> {
  const proxy = await getPlatformProxy<{ DB: { prepare(query: string): { all(): Promise<{ results: Row[] }> } } }>({
    configPath: CONFIG,
    persist: { path: join(persist, 'v3') },
    remoteBindings: false,
  });
  try {
    return (await proxy.env.DB.prepare('SELECT * FROM consent_receipts ORDER BY id').all()).results;
  } finally {
    await proxy.dispose();
  }
}

beforeAll(async () => {
  // The manifest the Worker imports, built from the static site's registry.
  await run(join(EXAMPLE, 'node_modules/.bin/consent-kit'), ['build', '--registry', '../static-site/privacy.registry.yaml', '--out', 'consent.gen'], { cwd: EXAMPLE, env: QUIET });
  manifest = JSON.parse(readFileSync(join(EXAMPLE, 'consent.gen/receipts.manifest.gen.json'), 'utf8')) as Manifest;

  persist = mkdtempSync(join(tmpdir(), 'consent-kit-d1-'));
  await run(join(EXAMPLE, 'node_modules/.bin/wrangler'), ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist], { cwd: EXAMPLE, env: QUIET });

  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  worker = await unstable_dev(join(EXAMPLE, 'src/worker.ts'), {
    config: CONFIG,
    ip: '127.0.0.1',
    port,
    persistTo: persist,
    // The page is served from the Worker's own origin below, as with a route on the site's zone.
    vars: { RECEIPTS_HMAC_KEY: KEY, ALLOWED_ORIGINS: origin, REQUESTS_FROM: 'requests@static-site.example' },
    logLevel: 'none',
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true, watch: false },
  });
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await worker?.stop();
  if (persist !== undefined) rmSync(persist, { recursive: true, force: true });
});

describe('the example Worker on D1', () => {
  const consentId = '4f9d3c1a-8b2e-4d6f-9a1c-3e5b7d9f1a2c';

  it('stores the receipts a browser sends, through the generated CookieConsent module', async () => {
    // The generated module, bundled the way a site bundles it: importing it installs the receipts.
    const script = buildSync({
      stdin: { contents: `import ${JSON.stringify(join(EXAMPLE, 'consent.gen/cookieconsent.config.gen.ts'))};`, resolveDir: EXAMPLE, loader: 'ts' },
      bundle: true,
      format: 'iife',
      target: 'es2020',
      write: false,
      logLevel: 'silent',
      nodePaths: [fileURLToPath(new URL('../node_modules', import.meta.url))],
    }).outputFiles[0]?.text;
    expect(script).toContain('sendBeacon');

    const page = await (browser as Browser).newPage();
    // Only the page itself is faked; the beacon goes to the real Worker.
    await page.route(`${origin}/`, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>site</title><script>${script}</script>` }));
    await page.goto(`${origin}/`);

    const decide = async (type: 'cc:onFirstConsent' | 'cc:onChange', categories: string[]) => {
      const response = page.waitForResponse((r) => r.url() === `${origin}${manifest.endpoint}`);
      await page.evaluate(
        ([type, cookie]) => window.dispatchEvent(new CustomEvent(type as string, { detail: { cookie } })),
        [type, { consentId, categories }] as const,
      );
      const answered = await response;
      expect(answered.request().method()).toBe('POST');
      expect(await answered.request().headerValue('origin')).toBe(origin);
      return answered.status();
    };
    expect(await decide('cc:onFirstConsent', ['necessary', 'analytics'])).toBe(204);
    expect(await decide('cc:onChange', ['necessary'])).toBe(204);
    await page.close();
  });

  it('refuses what is not a receipt of this policy, and stores nothing for it', async () => {
    const [policy] = manifest.policies;
    const body = {
      consentId,
      event: 'first',
      accepted: [{ purpose: 'analytics', version: policy?.consentPurposes.analytics }],
      rejected: [],
      policyHash: policy?.policyHash,
      revision: policy?.revision,
      timestamp: new Date().toISOString(),
    };
    const send = async (headers: Record<string, string>, payload: unknown = body) => {
      const response = await (worker as Unstable_DevWorker).fetch(manifest.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8', ...headers },
        body: JSON.stringify(payload),
      });
      return [response.status, ((await response.json()) as { error: string }).error];
    };
    expect(await send({ Origin: origin })).toEqual([422, 'receipt/missing-purpose']);
    expect(await send({ Origin: 'https://evil.example' })).toEqual([403, 'request/origin-forbidden']);
    expect(await send({})).toEqual([403, 'request/origin-missing']);
    expect(await send({ Origin: origin }, { ...body, ip: '203.0.113.7' })).toEqual([400, 'receipt/unexpected-fields']);
  });

  it('takes a data subject request from the form, tied to the browser\'s consent cookie, and answers 303', async () => {
    const response = await (worker as Unstable_DevWorker).fetch('/privacy/requests', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Origin: origin,
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: `cc_cookie=${encodeURIComponent(JSON.stringify({ categories: ['necessary'], consentId }))}`,
        'X-Forwarded-For': '203.0.113.7',
      },
      body: new URLSearchParams({ locale: 'en', email: 'ada@example.org', type: 'access', details: '', website: '' }).toString(),
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toMatch(/^\/privacy\/requests\?request=[0-9a-f]{32}$/);
    const form = await (worker as Unstable_DevWorker).fetch('/privacy/requests');
    expect(await form.text()).toContain('<form class="ck-subject-request" method="post" action="/privacy/requests"');
  });

  it('kept one append-only row per decision, with the hashed consent id and never the id itself', async () => {
    await worker?.stop();
    worker = undefined;
    const rows = await storedRows();
    const [policy] = manifest.policies;
    const subjectHash = createHmac('sha256', KEY).update(consentId).digest('hex');
    expect(rows).toEqual([
      {
        id: 1,
        subject_hash: subjectHash,
        event: 'first',
        accepted: JSON.stringify([{ purpose: 'analytics', version: policy?.consentPurposes.analytics }]),
        rejected: JSON.stringify([{ purpose: 'media', version: policy?.consentPurposes.media }]),
        policy_hash: policy?.policyHash,
        revision: policy?.revision,
        client_timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
        received_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      },
      expect.objectContaining({
        id: 2,
        subject_hash: subjectHash,
        event: 'change',
        accepted: '[]',
        rejected: JSON.stringify(['analytics', 'media'].map((purpose) => ({ purpose, version: policy?.consentPurposes[purpose] }))),
      }),
    ]);
    const stored = JSON.stringify(rows);
    expect(stored).not.toContain(consentId);
    expect(stored).not.toContain('127.0.0.1');
    expect(stored).not.toMatch(/Chrome|Mozilla/);
  });

  it('refuses to change a stored row, in D1 itself', async () => {
    const proxy = await getPlatformProxy<{ DB: { prepare(query: string): { run(): Promise<unknown> } } }>({
      configPath: CONFIG,
      persist: { path: join(persist, 'v3') },
      remoteBindings: false,
    });
    try {
      await expect(proxy.env.DB.prepare("UPDATE consent_receipts SET event = 'first'").run()).rejects.toThrow(/append-only/);
    } finally {
      await proxy.dispose();
    }
    expect((await storedRows()).map((row) => row.event)).toEqual(['first', 'change']);
  });
});

describe('the subject requests in D1', () => {
  it('kept the request with the same subject hash as the receipts, and nothing about the browser', async () => {
    const proxy = await getPlatformProxy<{ DB: { prepare(query: string): { all(): Promise<{ results: Row[] }>; run(): Promise<unknown> } } }>({
      configPath: CONFIG,
      persist: { path: join(persist, 'v3') },
      remoteBindings: false,
    });
    try {
      const { results } = await proxy.env.DB.prepare('SELECT * FROM subject_requests').all();
      const subjectHash = createHmac('sha256', KEY).update('4f9d3c1a-8b2e-4d6f-9a1c-3e5b7d9f1a2c').digest('hex');
      expect(results).toEqual([
        expect.objectContaining({ type: 'access', email: 'ada@example.org', subject_hash: subjectHash, details: null, status: 'received', locale: 'en' }),
      ]);
      const { results: receipts } = await proxy.env.DB.prepare('SELECT DISTINCT subject_hash FROM consent_receipts').all();
      expect(receipts).toEqual([{ subject_hash: subjectHash }]);
      expect(JSON.stringify(results)).not.toContain('203.0.113.7');
      // The triggers hold in D1 itself: a request's content is fixed, a closed one untouched.
      await expect(proxy.env.DB.prepare("UPDATE subject_requests SET email = 'mallory@example.org'").run()).rejects.toThrow(/cannot be changed/);
      await proxy.env.DB.prepare("UPDATE subject_requests SET status = 'closed', closed_at = '2026-12-01T00:00:00.000Z', outcome = 'data sent'").run();
      await expect(proxy.env.DB.prepare("UPDATE subject_requests SET outcome = 'nothing'").run()).rejects.toThrow(/closed request cannot be changed/);
    } finally {
      await proxy.dispose();
    }
  });
});

describe('the example migrations', () => {
  it.each(['0001_consent_receipts.sql', '0002_subject_requests.sql'])('%s is the one the package ships', (name) => {
    const shipped = readFileSync(root(`packages/server/migrations/${name}`), 'utf8');
    expect(readFileSync(join(EXAMPLE, `migrations/${name}`), 'utf8')).toBe(shipped);
  });
});
