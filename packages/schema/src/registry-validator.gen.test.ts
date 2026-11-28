import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Ajv } from 'ajv';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { AJV_OPTIONS, VALIDATOR_MODULE_PATH, generateValidatorModule } from '../scripts/generate-validator.ts';
import { validate as compiled } from './registry-validator.gen.ts';
import { registrySchema } from './schema.ts';

const fixturePath = fileURLToPath(new URL('../fixtures/vacation-planner.registry.yaml', import.meta.url));
const fixtureYaml = readFileSync(fixturePath, 'utf8');

describe('registry-validator.gen.ts', () => {
  it('is up to date with schema.ts (regenerate: pnpm --filter @consent-kit/schema generate)', () => {
    expect(readFileSync(VALIDATOR_MODULE_PATH, 'utf8')).toBe(generateValidatorModule());
  });

  it('reports exactly what Ajv compiling the schema at run time reports', () => {
    const atRunTime = new Ajv(AJV_OPTIONS).compile(registrySchema);
    type Validate = ((input: unknown) => boolean) & { errors?: unknown };
    const outcome = (validate: Validate, input: unknown) => ({ valid: validate(input), errors: validate.errors ?? null });
    const fixture = parse(fixtureYaml) as Record<string, unknown>;
    const samples: unknown[] = [
      fixture,
      {},
      { ...fixture, version: 2, unknown: true },
      { ...fixture, purposes: [{ id: 'Not An Id', retention: 'forever' }] },
      { ...fixture, artefacts: [{ id: 'x', kind: 'cookie', name: 'a', pattern: 'b', purposes: [] }] },
    ];
    for (const input of samples) expect(outcome(compiled, input)).toEqual(outcome(atRunTime, input));
    fc.assert(
      fc.property(fc.anything(), (input) => {
        expect(outcome(compiled, input)).toEqual(outcome(atRunTime, input));
      }),
    );
  });
});

describe('validation without eval (strict Content-Security-Policy)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('loads and validates with Function and eval replaced by throwing stubs', async () => {
    const refused = (name: string) =>
      function () {
        throw new EvalError(`${name} was called; a strict CSP would refuse it`);
      };
    // Stubbed before the module loads, so a compile at import time would be caught too.
    vi.resetModules();
    vi.stubGlobal('Function', refused('Function'));
    vi.stubGlobal('eval', refused('eval'));
    const { parseRegistry } = await import('./validate.ts');

    expect(parseRegistry(fixtureYaml).ok).toBe(true);
    const broken = parseRegistry(fixtureYaml.replace('version: 1', 'version: 2'));
    expect(broken.ok).toBe(false);
    expect(broken.ok ? [] : broken.errors.map((error) => error.path)).toContain('/version');
  });

  // V8's own switch for what 'unsafe-eval' controls: with it, `new Function` and
  // `eval` throw, exactly as in a browser enforcing script-src without 'unsafe-eval'.
  const strictNode = (script: string) =>
    spawnSync(
      process.execPath,
      [
        '--disallow-code-generation-from-strings',
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        '--input-type=module',
        '--eval',
        script,
      ],
      { encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) },
    );

  it('parses and validates a registry in a Node process that refuses code generation from strings', () => {
    const index = pathToFileURL(fileURLToPath(new URL('./index.ts', import.meta.url))).href;
    const result = strictNode(
      `import { readFileSync } from 'node:fs';\n` +
        `import { parseRegistry } from ${JSON.stringify(index)};\n` +
        `const text = readFileSync(${JSON.stringify(fixturePath)}, 'utf8');\n` +
        `const good = parseRegistry(text);\n` +
        `const bad = parseRegistry(text.replace('version: 1', 'version: 2'));\n` +
        `process.stdout.write(JSON.stringify({ good: good.ok, bad: bad.ok ? null : bad.errors[0] }));\n`,
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const { good, bad } = JSON.parse(result.stdout) as { good: boolean; bad: { path: string; line: number } };
    expect(good).toBe(true);
    expect(bad).toMatchObject({ path: '/version', line: 4 });
  });

  it('control: compiling the schema with Ajv at run time is refused in that process', () => {
    const result = strictNode(`import { Ajv } from 'ajv';\nnew Ajv().compile({ type: 'object' });\n`);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Code generation from strings disallowed/);
  });
});
