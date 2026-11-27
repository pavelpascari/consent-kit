import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('runs under plain node', () => {
  const bin = fileURLToPath(new URL('./bin.ts', import.meta.url));
  // Node strips types without a flag from 22.18; before that (22.6 to 22.17) it needs the flag
  // the shebang of bin.ts passes.
  const flags = (process.features as { typescript?: unknown }).typescript ? [] : ['--experimental-strip-types'];
  const result = spawnSync(process.execPath, [...flags, bin, '--help'], { encoding: 'utf8' });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('Usage: consent-kit <command> [options]');
});
