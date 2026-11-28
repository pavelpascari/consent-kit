/**
 * Test support: builds examples/static-site into a temp directory outside the
 * repo, optionally breaks it, and serves it (site + fake vendors) on free ports.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRegistry } from '@consent-kit/presets';
import type { PresetReport, Registry } from '@consent-kit/schema';
import { startSiteServer, startVendorServer, type SiteServer } from '../../../../examples/static-site/src/server.ts';

const exampleDir = fileURLToPath(new URL('../../../../examples/static-site/', import.meta.url));

export const EXAMPLE_PAGES = ['/', '/video.html', '/about.html'];

export interface ExampleOptions {
  /** Edit the built site (`dist/`) before it is served. `vendorOrigin` is the fake vendors' origin. */
  breakSite?: (siteDir: string, vendorOrigin: string) => void;
  /** Edit the fake vendors' files before they are served. */
  breakVendor?: (vendorDir: string) => void;
  guardMode?: 'throw' | 'record' | 'report' | 'enforce';
  /** Edit the registry (YAML text, written with the default vendor origin) before the site is built from it. */
  editRegistry?: (yaml: string) => string;
}

export interface RunningExample {
  url: string;
  vendorOrigin: string;
  /** The registry the site was built from (vendor origin already rewritten). */
  registry: Registry;
  /** Where the registry's preset-expanded entries came from. */
  presets?: PresetReport;
  /** Requests the fake vendors received. */
  vendorHits: string[];
  /** Bodies of the consent receipts the site received. */
  receipts: string[];
  /** The data subject requests the site received, and the emails its handler sent (both in memory). */
  requests: SiteServer['requests'];
  emails: SiteServer['emails'];
  close(): Promise<void>;
}

/** Rewrites a file and fails loudly when the edit changed nothing (a stale test fault). */
export function edit(file: string, change: (text: string) => string): void {
  const before = readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`edit of ${file} changed nothing`);
  writeFileSync(file, after);
}

/** Applies `change` to every built page. */
export function editPages(siteDir: string, change: (html: string) => string): void {
  for (const name of readdirSync(siteDir)) if (name.endsWith('.html')) edit(join(siteDir, name), change);
}

/** Adds a first-party script (same-origin, so neither the guard nor the CSP objects to it) to every page. */
export function addScript(siteDir: string, source: string): void {
  writeFileSync(join(siteDir, 'assets/fault.js'), source);
  editPages(siteDir, (html) => html.replace('</head>', '  <script src="/assets/fault.js" defer></script>\n  </head>'));
}

/** Adds a first-party stylesheet to every page. (An inline <style> would be refused by the site's strict Content-Security-Policy.) */
export function addStylesheet(siteDir: string, css: string): void {
  writeFileSync(join(siteDir, 'assets/fault.css'), css);
  editPages(siteDir, (html) => html.replace('</head>', '  <link rel="stylesheet" href="/assets/fault.css" />\n  </head>'));
}

export async function startExample(options: ExampleOptions = {}): Promise<RunningExample> {
  const work = mkdtempSync(join(tmpdir(), 'consent-kit-audit-'));
  const vendorDir = join(work, 'vendor');
  const siteDir = join(work, 'dist');
  const genDir = join(work, 'gen');
  cpSync(join(exampleDir, 'vendor'), vendorDir, { recursive: true });
  options.breakVendor?.(vendorDir);

  const vendor = await startVendorServer({ root: vendorDir, port: 0 });
  try {
    let registryArgs: string[] = [];
    if (options.editRegistry) {
      const edited = join(work, 'privacy.registry.yaml');
      writeFileSync(edited, options.editRegistry(readFileSync(join(exampleDir, 'privacy.registry.yaml'), 'utf8')));
      registryArgs = ['--registry', edited];
    }
    // The example's real build script, exactly as `pnpm build` runs it. Asynchronously: a
    // synchronous build blocks the test worker, and on a loaded machine vitest's worker RPC
    // ("Timeout calling onTaskUpdate") gives up while it waits.
    await promisify(execFile)(
      process.execPath,
      [
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        join(exampleDir, 'src/build.ts'),
        '--out', siteDir,
        '--gen', genDir,
        '--vendor-origin', vendor.origin,
        '--guard-mode', options.guardMode ?? 'record',
        ...registryArgs,
      ],
      { cwd: exampleDir },
    );
    options.breakSite?.(siteDir, vendor.origin);
    const parsed = parseRegistry(readFileSync(join(genDir, 'privacy.registry.yaml'), 'utf8'));
    if (!parsed.ok) throw new Error(`the example registry is invalid: ${parsed.errors.map((e) => e.message).join('; ')}`);
    const site = await startSiteServer({ root: siteDir, port: 0, genDir });
    return {
      url: site.origin,
      vendorOrigin: vendor.origin,
      registry: parsed.registry,
      presets: parsed.presets,
      vendorHits: vendor.hits,
      receipts: site.receipts,
      requests: site.requests,
      emails: site.emails,
      close: async () => {
        await Promise.all([site.close(), vendor.close()]);
        rmSync(work, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await vendor.close();
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}
