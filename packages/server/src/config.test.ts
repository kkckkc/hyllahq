import { describe, expect, it } from 'vitest';
import { loadDbConfig, loadServerConfig } from './config';

const secret = 'x'.repeat(32);

describe('loadServerConfig', () => {
  it('applies defaults', () => {
    const config = loadServerConfig({ JWT_SECRET: secret, PORT: '' });

    expect(config.port).toBe(3100);
    expect(config.authMode).toBe('local');
    expect(config.jwt.accessExpirySeconds).toBe(3600);
    expect(config.jwt.refreshExpirySeconds).toBe(7 * 86400);
    expect(config.trustedProxies).toEqual([]);
    expect(config.securityEventRetentionDays).toBe(90);
  });

  it.each([
    [{}, 'JWT_SECRET is required'],
    [{ JWT_SECRET: 'short' }, 'at least 32 characters'],
    [{ JWT_SECRET: secret, AUTH_MODE: 'oidc' }, 'AUTH_MODE'],
    [{ JWT_SECRET: secret, JWT_ACCESS_TOKEN_EXPIRY: 'soon' }, 'Expected a duration'],
    [{ JWT_SECRET: secret, TRUSTED_PROXIES: 'nginx' }, 'Not an IP address'],
    [{ JWT_SECRET: secret, SECURITY_EVENT_RETENTION_DAYS: '0' }, 'SECURITY_EVENT_RETENTION_DAYS']
  ])('rejects %o', (env, message) => {
    expect(() => loadServerConfig(env)).toThrow(message);
  });
});

describe('loadDbConfig', () => {
  it('defaults to sqlite', () => {
    expect(loadDbConfig({})).toEqual({ driver: 'sqlite', path: './data/hyllahq.db' });
  });

  it('requires a URL for postgres', () => {
    expect(() => loadDbConfig({ DB_DRIVER: 'postgres' })).toThrow('DATABASE_URL');
  });
});
