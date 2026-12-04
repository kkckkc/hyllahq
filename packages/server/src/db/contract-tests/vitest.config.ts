import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['**/*.contract.test.ts'],
    dir: import.meta.dirname,
    testTimeout: 20000,
    hookTimeout: 20000
  }
});
