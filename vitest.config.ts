import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/*/src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/contract-tests/**', 'packages/e2e/**'],
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**/*.{ts,tsx}'],
      exclude: [
        '**/*.test.ts',
        '**/*.stories.*',
        '**/*.d.ts',
        '**/contract-tests/**',
        'packages/e2e/**'
      ],
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: 'coverage'
    }
  }
});
