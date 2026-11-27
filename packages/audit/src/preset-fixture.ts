/**
 * Runs a preset's fixture: loads the tool on an otherwise empty page, in a
 * real browser, and compares what it does with what the preset declares.
 *
 * The page is served from a throw-away local server, so the tool sees an
 * ordinary first-party site and the vendor (live, or a local fake) is a third
 * party. Nothing is consent-gated: the question is not "is consent respected"
 * but "is the preset's declaration complete and still true".
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { adoptPreset } from '@consent-kit/presets';
import { fillPlaceholders, type PresetDefinition } from '@consent-kit/schema';
import { chromium, type Browser } from 'playwright';
import { attributeDrift, exercisedIds, undeclared } from './analysis.ts';
import { declare } from './matching.ts';
import { Session } from './session.ts';
import type { Finding } from './types.ts';

export interface PresetFixtureOptions {
  /** Parameter values that replace the fixture's own (e.g. the origin of a local fake vendor). */
  with?: Record<string, string>;
  /** `live` when the vendor's real service is on the other end. Default `offline`. */
  against?: 'live' | 'offline';
  /** Reuse a browser (must be Chromium). */
  browser?: Browser;
  headless?: boolean;
  /** A page has settled when no request has started or finished for this long. Default 500 ms. */
  settleMs?: number;
  /** Default 15000 ms. */
  timeoutMs?: number;
}

export interface PresetFixtureResult {
  /** Nothing missing, nothing undeclared, no attribute drift. */
  ok: boolean;
  preset: string;
  version: string;
  against: 'live' | 'offline';
  /** Default ids of the declared artefacts that were observed. */
  observed: string[];
  /** Default ids the fixture expects but the page view did not produce: the declaration may be stale. */
  missing: string[];
  /** What the tool did that the preset does not declare: a new cookie, storage key or origin. Each carries a ready-to-paste entry. */
  undeclared: Finding[];
  /** Declared cookies whose observed attributes differ, e.g. a longer lifetime. */
  attributeDrift: Finding[];
}

/** Runs `preset.fixture` once. Throws only when the page cannot be served or loaded at all. */
export async function runPresetFixture(preset: PresetDefinition, options: PresetFixtureOptions = {}): Promise<PresetFixtureResult> {
  const parameters = { ...preset.fixture.with, ...options.with };
  // "What the preset declares", as a plain registry with every purpose a granted consent category.
  const registry = adoptPreset(preset, { with: parameters });
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${preset.id} fixture</title>` +
    `${fillPlaceholders(preset.fixture.head, parameters)}</head><body>${fillPlaceholders(preset.fixture.body ?? '', parameters)}</body></html>`;

  const server = createServer((request, response) => {
    if (new URL(request.url ?? '/', 'http://fixture.invalid').pathname !== '/') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  // Addressed as "localhost" so that a fake vendor on 127.0.0.1 is still another site.
  const siteUrl = `http://localhost:${(server.address() as AddressInfo).port}/`;

  const ownBrowser = options.browser === undefined;
  const browser = options.browser ?? (await chromium.launch({ headless: options.headless ?? true }));
  try {
    const session = await Session.open(browser, {
      siteUrl,
      settleMs: options.settleMs ?? 500,
      timeoutMs: options.timeoutMs ?? 15_000,
      consentCookieName: 'cc_cookie',
    });
    try {
      const declared = declare(registry, siteUrl);
      session.setPhase('preset fixture', declared.consentCategories);
      await session.visit('/');
      const exercised = exercisedIds(declared, session.observations);
      const unknown = new Map<string, Finding>();
      for (const finding of undeclared(declared, session.observations)) unknown.set(`${finding.kind}|${finding.key}`, unknown.get(`${finding.kind}|${finding.key}`) ?? finding);
      const drift = attributeDrift(registry, declared, session.observations);
      const missing = preset.fixture.expect.filter((id) => !exercised.has(id));
      return {
        ok: missing.length === 0 && unknown.size === 0 && drift.length === 0,
        preset: preset.id,
        version: preset.version,
        against: options.against ?? 'offline',
        observed: registry.artefacts.map((artefact) => artefact.id).filter((id) => exercised.has(id)),
        missing,
        undeclared: [...unknown.values()],
        attributeDrift: drift,
      };
    } finally {
      await session.close();
    }
  } finally {
    if (ownBrowser) await browser.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
}
