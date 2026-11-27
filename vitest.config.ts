import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/test/**/*.test.ts'],
    // Browser suites build the example site and start servers in beforeAll;
    // the 10 s default is too tight when the machine is busy.
    hookTimeout: 120_000,
  },
});
