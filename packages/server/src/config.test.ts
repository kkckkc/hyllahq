import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { loadDbConfig, loadJobServerConfig, loadServerConfig } from './config';

const secret = 'x'.repeat(32);

describe('loadServerConfig', () => {
  it('applies defaults', () => {
    const config = loadServerConfig({ JWT_SECRET: secret, PORT: '' });

    expect(config.port).toBe(3100);
    expect(config.authMode).toBe('local');
    expect(config.jwt.accessExpirySeconds).toBe(3600);
    expect(config.jwt.refreshExpirySeconds).toBe(7 * 86400);
    expect(config.trustedProxies).toEqual([]);
  });

  it.each([
    [{}, 'JWT_SECRET is required'],
    [{ JWT_SECRET: 'short' }, 'at least 32 characters'],
    [{ JWT_SECRET: secret, AUTH_MODE: 'oidc' }, 'AUTH_MODE'],
    [{ JWT_SECRET: secret, JWT_ACCESS_TOKEN_EXPIRY: 'soon' }, 'Expected a duration'],
    [{ JWT_SECRET: secret, TRUSTED_PROXIES: 'nginx' }, 'Not an IP address']
  ])('rejects %o', (env, message) => {
    expect(() => loadServerConfig(env)).toThrow(message);
  });
});

describe('loadDbConfig', () => {
  it('defaults to sqlite', () => {
    expect(loadDbConfig({})).toEqual({
      driver: 'sqlite',
      path: resolve(import.meta.dirname, '../data/hyllahq.db')
    });
  });

  it('requires a URL for postgres', () => {
    expect(() => loadDbConfig({ DB_DRIVER: 'postgres' })).toThrow('DATABASE_URL');
  });
});

describe('loadJobServerConfig', () => {
  it('applies defaults without needing the server secrets', () => {
    const config = loadJobServerConfig({});

    expect(config.maxConcurrency).toBe(2);
    expect(config.securityEventRetentionDays).toBe(90);
    expect(config.jobRunRetentionDays).toBe(30);
  });

  it.each([
    [{ SECURITY_EVENT_RETENTION_DAYS: '0' }, 'SECURITY_EVENT_RETENTION_DAYS'],
    [{ JOB_SERVER_LEASE_DURATION_MS: '1000' }, 'must be greater than']
  ])('rejects %o', (env, message) => {
    expect(() => loadJobServerConfig(env)).toThrow(message);
  });
});
