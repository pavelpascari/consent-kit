import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { GuardManifest } from '@consent-kit/schema';
import { buildSync } from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { RUNTIME_MODULE_PATH, generateRuntimeModule } from '../scripts/generate-runtime.ts';
import { renderInlineGuard } from './inline.ts';
import type { InlineGuardOptions } from './types.ts';

const manifest: GuardManifest = {
  cookies: [
    { id: 'session', name: 'sid', categories: [] },
    { id: 'ga', pattern: '^_ga', categories: ['analytics'] },
  ],
  localStorage: [{ id: 'theme', name: 'theme', categories: [] }],
  sessionStorage: [],
  indexedDB: [],
  scripts: [{ id: 'own', name: '/', categories: [] }],
  iframes: [],
  endpoints: [],
};
const options: InlineGuardOptions = { manifest, mode: 'enforce', reportUrl: 'https://shop.example/__ck/report' };

const inlineSource = fileURLToPath(new URL('./inline.ts', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'ck-guard-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Renders the same options in a separate plain-Node process that imports `moduleUrl`. */
function renderInChildProcess(moduleUrl: string, nodeFlags: string[] = []): string {
  const script =
    `import { renderInlineGuard } from ${JSON.stringify(moduleUrl)};\n` +
    `process.stdout.write(renderInlineGuard(${JSON.stringify(options)}));\n`;
  const result = spawnSync(process.execPath, [...nodeFlags, '--input-type=module', '--eval', script], { encoding: 'utf8' });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

describe('runtime.gen.ts', () => {
  it('is up to date with runtime.ts (regenerate: pnpm --filter @consent-kit/guard generate)', () => {
    expect(readFileSync(RUNTIME_MODULE_PATH, 'utf8')).toBe(generateRuntimeModule());
  });
});

describe('renderInlineGuard is byte-identical across loaders', () => {
  const underVitest = renderInlineGuard(options);

  it('source loaded by Node type stripping', () => {
    // Node strips types without a flag from 22.18; before that it needs the flag.
    const flags = (process.features as { typescript?: unknown }).typescript
      ? []
      : ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];
    expect(renderInChildProcess(pathToFileURL(inlineSource).href, flags)).toBe(underVitest);
  });

  it('bundled and minified JavaScript, as a consumer bundler or the published dist would load it', () => {
    const outfile = join(scratch, 'inline.bundle.mjs');
    buildSync({ entryPoints: [inlineSource], outfile, bundle: true, minify: true, format: 'esm', target: 'es2022', logLevel: 'silent' });
    expect(renderInChildProcess(pathToFileURL(outfile).href)).toBe(underVitest);
  });
});
