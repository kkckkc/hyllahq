import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.contract.test.ts'],
    globalSetup: [`${import.meta.dirname}/globalSetup.ts`],
    dir: import.meta.dirname,
    // Running against PostgreSQL in parallel puts too much load on the machine
    fileParallelism: !process.env['TEST_DATABASE_URL'],
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
