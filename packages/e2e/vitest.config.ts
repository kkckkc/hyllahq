import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/api/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    globalSetup: ['src/support/globalSetup.ts'],
    // The files share the servers and run one after another
    fileParallelism: false
  }
});
