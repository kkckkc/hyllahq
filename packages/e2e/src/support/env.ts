import { resolve } from 'node:path';

// Separate from the development ports and database, so a running `pnpm dev` is left alone
const off = Number(process.env['E2E_OFFSET'] ?? 0);
export const serverPort = 3190 + off;
export const webPort = 5190 + off;
export const modelPort = 3191 + off;
export const amazonPort = 3192 + off;
export const merchantPort = 3193 + off;
export const adminUsername = 'e2e-admin';
export const adminPassword = 'orange-kettle-42';
export const devSwitcherKey = 'a'.repeat(64);

export const authFile = resolve(import.meta.dirname, `../../.auth/admin${off}.json`);

export const e2eEnv: Record<string, string> = {
  NODE_ENV: 'development',
  DB_DRIVER: 'sqlite',
  STORAGE_DRIVER: 'fs',
  STORAGE_FS_PATH: resolve(import.meta.dirname, `../../data/e2e-files${off}`),
  SQLITE_PATH: resolve(import.meta.dirname, `../../data/e2e${off}.db`),
  JWT_SECRET: 'e2e-only-secret-that-is-at-least-32-characters',
  DEV_USER_SWITCHER_ENABLED: 'true',
  DEV_USER_SWITCHER_KEY: devSwitcherKey,
  DEV_USER_SWITCHER_TRUSTED_PROXIES: '127.0.0.1',
  AI_ENCRYPTION_KEY: 'e2e-only-key-that-is-at-least-32-characters',
  OPENAI_API_KEY: 'e2e-model-key',
  OPENAI_BASE_URL: `http://127.0.0.1:${modelPort}/v1`,
  // A fake Selling Partner API, which the Amazon test starts
  AMAZON_SP_API_URL: `http://127.0.0.1:${amazonPort}`,
  // A fake Merchant API, which the Merchant Center test starts
  GOOGLE_MERCHANT_API_URL: `http://127.0.0.1:${merchantPort}`,
  PORT: String(serverPort)
};
