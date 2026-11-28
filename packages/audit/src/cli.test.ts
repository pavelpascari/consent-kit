import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, run } from './cli.ts';
import { CHECK_IDS, CHECK_TITLES, type AuditOptions, type AuditReport } from './types.ts';

const registryFile = fileURLToPath(new URL('../../schema/fixtures/vacation-planner.registry.yaml', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'consent-kit-audit-cli-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function fakeReport(ok: boolean): AuditReport {
  return {
    ok,
    url: 'https://site.example/',
    pages: ['/'],
    strict: false,
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 1000,
    checks: CHECK_IDS.map((id) => ({ id, title: CHECK_TITLES[id], status: ok ? 'pass' : 'fail', findings: [], durationMs: 1 })),
    coverage: { exercised: [], unexercised: [], undeclared: [], wrongPurpose: [], attributeDrift: [] },
    summary: { passed: ok ? 9 : 0, warned: 0, failed: ok ? 0 : 9, skipped: 0 },
    csp: { level: 'strict', deviations: [] },
    receipts: { endpoint: '/consent-receipts' },
  };
}

async function cli(args: string[], ok = true) {
  let stdout = '';
  let stderr = '';
  const calls: AuditOptions[] = [];
  const code = await run(args, {
    cwd: work,
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    audit: async (options) => {
      calls.push(options);
      return fakeReport(ok);
    },
  });
  return { code, stdout, stderr, calls };
}

describe('consent-kit-audit', () => {
  it('audits the URL against the registry and exits 0 when it passes', async () => {
    const { code, stdout, calls } = await cli(['https://site.example', '--registry', registryFile]);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toContain('consent-kit audit of https://site.example/');
    expect(stdout).toContain('Audit passed');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: 'https://site.example', strict: false, headless: true, pages: undefined, checks: undefined });
    expect(calls[0]?.registry.controller.name).toBe('Vacation Planner');
  });

  it('exits 1 when a check fails', async () => {
    const { code, stdout } = await cli(['https://site.example', '--registry', registryFile], false);
    expect(code).toBe(EXIT_FAILED);
    expect(stdout).toContain('Audit FAILED');
  });

  it('passes pages, checks, --strict and --headed through', async () => {
    const { calls } = await cli([
      'https://site.example', '--registry', registryFile, '--page', '/', '--page', '/about', '--check', 'banner-ux', '--strict', '--headed',
    ]);
    expect(calls[0]).toMatchObject({ pages: ['/', '/about'], checks: ['banner-ux'], strict: true, headless: false });
  });

  it('prints the report as JSON with --json', async () => {
    const { code, stdout } = await cli(['https://site.example', '--registry', registryFile, '--json']);
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true, url: 'https://site.example/', summary: { passed: 9 } });
  });

  it('loads an exercise module', async () => {
    writeFileSync(join(work, 'exercise.mjs'), 'export default async function exercise(page) { await page.click("#x"); }\n');
    const { calls } = await cli(['https://site.example', '--registry', registryFile, '--exercise', 'exercise.mjs']);
    expect(calls[0]?.exercise?.name).toBe('exercise');
    writeFileSync(join(work, 'empty.mjs'), 'export const nothing = 1;\n');
    const bad = await cli(['https://site.example', '--registry', registryFile, '--exercise', 'empty.mjs']);
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.stderr).toContain('empty.mjs has no default-exported function');
  });

  it('prints help', async () => {
    const { code, stdout, calls } = await cli(['--help']);
    expect(code).toBe(EXIT_OK);
    expect(stdout).toContain("Usage: consent-kit-audit <url> --registry <path> [options]");
    expect(calls).toHaveLength(0);
  });

  it.each([
    [[], 'expected the URL of the site to audit'],
    [['https://site.example'], '--registry <path> is required'],
    [['site.example', '--registry', registryFile], '"site.example" is not an http(s) URL'],
    [['https://site.example', 'extra', '--registry', registryFile], 'unexpected argument "extra"'],
    [['https://site.example', '--registry', registryFile, '--check', 'nope'], 'unknown check "nope"'],
    [['https://site.example', '--registry', registryFile, '--nope'], "Unknown option '--nope'"],
  ])('rejects %j with exit 2', async (args, message) => {
    const { code, stderr, calls } = await cli(args);
    expect(code).toBe(EXIT_USAGE);
    expect(stderr).toContain(message);
    expect(calls).toHaveLength(0);
  });

  it('exits 2 for a registry that is missing or invalid, without launching a browser', async () => {
    const missing = await cli(['https://site.example', '--registry', 'nowhere.yaml']);
    expect(missing.code).toBe(EXIT_USAGE);
    expect(missing.stderr).toContain('cannot read nowhere.yaml');

    writeFileSync(join(work, 'bad.yaml'), 'version: 1\npurposes: []\n');
    const invalid = await cli(['https://site.example', '--registry', 'bad.yaml']);
    expect(invalid.code).toBe(EXIT_USAGE);
    expect(invalid.stderr).toContain('bad.yaml is not a valid registry');
    expect(invalid.calls).toHaveLength(0);
  });
});

describe('embedded in another CLI', () => {
  async function embedded(args: string[], io: { programName?: string; defaultRegistry?: string }) {
    let stdout = '';
    let stderr = '';
    const calls: AuditOptions[] = [];
    const code = await run(args, {
      cwd: work,
      stdout: { write: (text) => (stdout += text) },
      stderr: { write: (text) => (stderr += text) },
      audit: async (options) => {
        calls.push(options);
        return fakeReport(true);
      },
      ...io,
    });
    return { code, stdout, stderr, calls };
  }

  it('falls back to defaultRegistry when --registry is not given', async () => {
    const { code, calls } = await embedded(['https://site.example'], { defaultRegistry: registryFile });
    expect(code).toBe(EXIT_OK);
    expect(calls[0]?.registry.controller.name).toBe('Vacation Planner');
  });

  it('names itself as programName in help and errors', async () => {
    const help = await embedded(['--help'], { programName: 'consent-kit audit', defaultRegistry: 'privacy.registry.yaml' });
    expect(help.stdout).toContain('Usage: consent-kit audit <url> [options]');
    expect(help.stdout).toContain('(default: privacy.registry.yaml)');
    expect(help.stdout).not.toContain('consent-kit-audit');
    const usage = await embedded([], { programName: 'consent-kit audit' });
    expect(usage.code).toBe(EXIT_USAGE);
    expect(usage.stderr).toContain('consent-kit audit: expected the URL of the site to audit. Run "consent-kit audit --help" for usage.');
  });
});
