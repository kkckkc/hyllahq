import { defineConfig } from 'vitest/config';

// Running the PostgreSQL test files in parallel puts too much load on the machine
const sequential = process.env['TEST_DB_DRIVER'] === 'postgres';

const include = ['packages/*/src/**/*.test.ts'];
const exclude = ['**/node_modules/**', '**/contract-tests/**', 'packages/e2e/**'];

export default defineConfig({
  test: {
    // Worker threads start faster than forked processes; each file still gets its own isolated module graph
    pool: 'threads',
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
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          setupFiles: ['./vitest.setup.ts'],
          include,
          exclude: [...exclude, '**/*.db.test.ts']
        }
      },
      {
        extends: true,
        test: {
          name: 'db',
          fileParallelism: !sequential,
          // Setup that seeds demo data can pass the default 10 s on a slow PostgreSQL runner
          hookTimeout: 20_000,
          environment: 'node',
          setupFiles: ['./vitest.setup.ts'],
          globalSetup: ['./packages/server/src/db/contract-tests/dbTestsGlobalSetup.ts'],
          include: ['packages/*/src/**/*.db.test.ts'],
          exclude
        }
      }
    ]
  }
});
