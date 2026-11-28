import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/test/**/*.test.ts', 'test/**/*.test.ts'],
    // Browser suites build the example site and start servers in beforeAll;
    // the 10 s default is too tight when the machine is busy.
    hookTimeout: 120_000,
    // Property tests and the TypeScript-API tests run in well under a second
    // each, but exceeded the 5 s default when the whole suite ran under load.
    testTimeout: 30_000,
    // Many files start Chromium, servers and builds. One worker per core oversubscribes the
    // machine badly enough that a worker misses vitest's own RPC deadline ("Timeout calling
    // onTaskUpdate") although every test passes.
    maxWorkers: '50%',
  },
});
