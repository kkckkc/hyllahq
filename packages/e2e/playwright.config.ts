import { defineConfig, devices } from '@playwright/test';
import {
  adminPassword,
  adminUsername,
  authFile,
  e2eEnv,
  modelPort,
  serverPort,
  webPort
} from './src/support/env';

export default defineConfig({
  testDir: './src/ui',
  testMatch: '**/*.spec.ts',
  // Tests share one seeded database
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${webPort}`,
    // The app follows the browser until a user has chosen, and the tests read English texts
    locale: 'en-GB',
    timezoneId: 'UTC',
    trace: 'retain-on-failure'
  },
  projects: [
    { name: 'setup', testMatch: '**/auth.setup.ts' },
    {
      name: 'chromium',
      testIgnore: '**/login.spec.ts',
      use: { ...devices['Desktop Chrome'], storageState: authFile },
      dependencies: ['setup']
    },
    {
      name: 'chromium-anonymous',
      testMatch: '**/login.spec.ts',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup']
    }
  ],
  webServer: [
    {
      command: 'node src/support/modelStub.mjs',
      url: `http://127.0.0.1:${modelPort}`,
      reuseExistingServer: false,
      env: { PORT: String(modelPort) }
    },
    {
      // Bootstrap starts from scratch, so every run sees the same seeded data, and the tests make
      // releases of their own;
      // a developer's setup file would replace the AI settings the tests rely on
      command:
        'pnpm --filter @hyllahq/server bootstrap --no-setup-file --no-releases && pnpm --filter @hyllahq/server start',
      cwd: '../..',
      url: `http://localhost:${serverPort}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { ...e2eEnv, ADMIN_USERNAME: adminUsername, ADMIN_PASSWORD: adminPassword }
    },
    {
      command: 'pnpm --filter @hyllahq/web dev --bypass-lock',
      cwd: '../..',
      url: `http://localhost:${webPort}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { PORT: String(webPort), SERVER_PORT: String(serverPort) }
    }
  ]
});
