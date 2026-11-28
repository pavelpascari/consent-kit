import type { Options } from 'tsup';

/**
 * Shared build for every publishable package: bundled ESM plus `.d.ts` in `dist/`.
 * Dependencies (including other workspace packages) stay external. Bundling per
 * package is what resolves the explicit `.ts` import extensions used in source.
 */
export function packageBuild(entry: string[], overrides: Options = {}): Options {
  return {
    entry,
    outDir: 'dist',
    format: ['esm'],
    target: 'es2022',
    platform: 'neutral',
    dts: true,
    clean: true,
    // No source maps in the published packages: they would point at src/, which is not shipped.
    sourcemap: false,
    splitting: true,
    treeshake: true,
    // Keep `node:crypto` as written; a bare `crypto` import means something else to browser bundlers.
    removeNodeProtocol: false,
    ...overrides,
  };
}
