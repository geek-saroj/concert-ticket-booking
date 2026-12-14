import { defineConfig } from 'vitest/config';

// Integration and e2e tests run against real PostgreSQL and Redis containers.
// Files share one database, so they run one at a time; concurrency is exercised inside tests.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/support/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
