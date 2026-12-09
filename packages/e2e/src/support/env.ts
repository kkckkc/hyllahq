import { resolve } from 'node:path';

// Separate from the development ports and database, so a running `pnpm dev` is left alone
export const serverPort = 3190;
export const webPort = 5190;
export const adminUsername = 'e2e-admin';
export const adminPassword = 'e2e-password-123';

export const authFile = resolve(import.meta.dirname, '../../.auth/admin.json');

export const e2eEnv: Record<string, string> = {
  NODE_ENV: 'development',
  DB_DRIVER: 'sqlite',
  SQLITE_PATH: resolve(import.meta.dirname, '../../data/e2e.db'),
  JWT_SECRET: 'e2e-only-secret-that-is-at-least-32-characters',
  PORT: String(serverPort)
};
