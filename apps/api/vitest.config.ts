import { defineConfig } from 'vitest/config';

// Unit tests: no I/O, colocated with the code they cover.
export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    setupFiles: ['test/support/silence-logs.ts'],
  },
});
