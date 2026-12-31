import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadAdminConfig,
  loadDemoAiConfig,
  loadSetupEnv,
  loadDbConfig,
  loadEmailConfig,
  loadJobServerConfig,
  loadServerConfig,
  loadStorageConfig,
  loadExternalConnectorConfig,
  loadWebhookConfig
} from './config';

const secret = 'x'.repeat(32);

describe('loadServerConfig', () => {
  it('applies defaults', () => {
    const config = loadServerConfig({ JWT_SECRET: secret, PORT: '' });

    expect(config.port).toBe(3100);
    expect(config.authMode).toBe('local');
    expect(config.jwt.accessExpirySeconds).toBe(3600);
    expect(config.jwt.refreshExpirySeconds).toBe(7 * 86400);
    expect(config.trustedProxies).toEqual([]);
    expect(config.dev).toEqual({
      apiDelayMs: 0,
      apiDelayVarianceMs: 0,
      userSwitcherEnabled: false,
      userSwitcherTrustedProxies: []
    });
    expect(config.assets.maxFileBytes).toBe(200 * 1024 * 1024);
  });

  it('reads the largest asset upload, and refuses one that is not a positive number', () => {
    expect(
      loadServerConfig({ JWT_SECRET: secret, ASSET_MAX_FILE_BYTES: '1048576' }).assets.maxFileBytes
    ).toBe(1048576);
    expect(() => loadServerConfig({ JWT_SECRET: secret, ASSET_MAX_FILE_BYTES: '0' })).toThrow(
      'ASSET_MAX_FILE_BYTES'
    );
  });

  it('reads the public app URL for product image links without email or OIDC enabled', () => {
    expect(loadServerConfig({ JWT_SECRET: secret }).publicAppUrl).toBeUndefined();
    expect(
      loadServerConfig({
        JWT_SECRET: secret,
        PUBLIC_APP_URL: 'https://pim.example/'
      }).publicAppUrl
    ).toBe('https://pim.example');
  });

  it('reads the development options', () => {
    const config = loadServerConfig({
      JWT_SECRET: secret,
      DEV_API_DELAY_MS: '500',
      DEV_API_DELAY_VARIANCE_MS: '200',
      DEV_USER_SWITCHER_ENABLED: 'true',
      DEV_USER_SWITCHER_KEY: 'a'.repeat(64),
      DEV_USER_SWITCHER_TRUSTED_PROXIES: '127.0.0.1, ::1'
    });

    expect(config.dev).toEqual({
      apiDelayMs: 500,
      apiDelayVarianceMs: 200,
      userSwitcherEnabled: true,
      userSwitcherKey: 'a'.repeat(64),
      userSwitcherTrustedProxies: ['127.0.0.1', '::1']
    });
  });

  it('refuses development options in production', () => {
    const production = { JWT_SECRET: secret, NODE_ENV: 'production' };

    expect(() => loadServerConfig({ ...production, DEV_USER_SWITCHER_ENABLED: 'false' })).toThrow(
      'not allowed in production: DEV_USER_SWITCHER_ENABLED'
    );
    expect(() => loadServerConfig({ ...production, DEV_API_DELAY_MS: '10' })).toThrow(
      'not allowed in production: DEV_API_DELAY_MS'
    );
    expect(loadServerConfig({ ...production, DEV_API_DELAY_MS: '' }).dev.apiDelayMs).toBe(0);
  });

  it.each([
    ['DEV_USER_SWITCHER_ENABLED', 'true'],
    ['DEV_USER_SWITCHER_KEY', 'a'.repeat(64)],
    ['DEV_USER_SWITCHER_TRUSTED_PROXIES', '127.0.0.1']
  ])('refuses %s in production', (name, value) => {
    expect(() =>
      loadServerConfig({ JWT_SECRET: secret, NODE_ENV: 'production', [name]: value })
    ).toThrow(`not allowed in production: ${name}`);
  });

  it.each([
    [{}, 'JWT_SECRET is required'],
    [{ JWT_SECRET: 'short' }, 'at least 32 characters'],
    [{ JWT_SECRET: secret, AUTH_MODE: 'saml' }, 'AUTH_MODE'],
    [{ JWT_SECRET: secret, AUTH_MODE: 'oidc' }, 'OIDC_ISSUER'],
    [{ JWT_SECRET: secret, JWT_ACCESS_TOKEN_EXPIRY: 'soon' }, 'Expected a duration'],
    [{ JWT_SECRET: secret, TRUSTED_PROXIES: 'nginx' }, 'Not an IP address'],
    [{ JWT_SECRET: secret, DEV_API_DELAY_MS: '-5' }, 'DEV_API_DELAY_MS'],
    [{ JWT_SECRET: secret, DEV_USER_SWITCHER_ENABLED: 'yes' }, 'DEV_USER_SWITCHER_ENABLED'],
    [
      { JWT_SECRET: secret, DEV_USER_SWITCHER_ENABLED: 'true' },
      'DEV_USER_SWITCHER_KEY is required'
    ],
    [{ JWT_SECRET: secret, DEV_USER_SWITCHER_KEY: 'short' }, 'DEV_USER_SWITCHER_KEY'],
    [
      { JWT_SECRET: secret, DEV_USER_SWITCHER_TRUSTED_PROXIES: 'nginx' },
      'DEV_USER_SWITCHER_TRUSTED_PROXIES'
    ]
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

describe('loadStorageConfig', () => {
  it('defaults to a directory under the server package', () => {
    expect(loadStorageConfig({ STORAGE_DRIVER: '' })).toEqual({
      driver: 'fs',
      path: resolve(import.meta.dirname, '../data/files')
    });
  });

  it('keeps an absolute path', () => {
    expect(loadStorageConfig({ STORAGE_FS_PATH: '/data/files' })).toEqual({
      driver: 'fs',
      path: '/data/files'
    });
  });

  it('allows memory storage only outside production', () => {
    expect(loadStorageConfig({ STORAGE_DRIVER: 'memory' })).toEqual({
      driver: 'memory'
    });
    expect(() => loadStorageConfig({ STORAGE_DRIVER: 'memory', NODE_ENV: 'production' })).toThrow(
      'STORAGE_DRIVER=memory is not allowed in production'
    );
  });

  it('rejects an unknown driver', () => {
    expect(() => loadStorageConfig({ STORAGE_DRIVER: 'ftp' })).toThrow('STORAGE_DRIVER');
  });

  it('reads s3 storage with defaults', () => {
    expect(loadStorageConfig({ STORAGE_DRIVER: 's3', STORAGE_S3_BUCKET: 'files' })).toEqual({
      driver: 's3',
      bucket: 'files',
      region: 'us-east-1',
      endpoint: undefined,
      keyPrefix: '',
      credentials: undefined,
      forcePathStyle: false,
      presign: { enabled: false, ttlSeconds: 300 }
    });
  });

  it('reads s3 storage for a compatible service', () => {
    expect(
      loadStorageConfig({
        STORAGE_DRIVER: 's3',
        STORAGE_S3_BUCKET: 'files',
        STORAGE_S3_ENDPOINT: 'http://localhost:9000',
        STORAGE_S3_KEY_PREFIX: '/hyllahq/prod/',
        STORAGE_S3_ACCESS_KEY_ID: 'key',
        STORAGE_S3_SECRET_ACCESS_KEY: 'secret',
        STORAGE_S3_PRESIGN_DOWNLOADS: 'true',
        STORAGE_S3_PRESIGN_TTL: '10m'
      })
    ).toMatchObject({
      endpoint: 'http://localhost:9000',
      keyPrefix: 'hyllahq/prod',
      credentials: { accessKeyId: 'key', secretAccessKey: 'secret' },
      forcePathStyle: true,
      presign: { enabled: true, ttlSeconds: 600 }
    });
  });

  it('requires a bucket and complete credentials for s3', () => {
    expect(() => loadStorageConfig({ STORAGE_DRIVER: 's3' })).toThrow('STORAGE_S3_BUCKET');
    expect(() =>
      loadStorageConfig({
        STORAGE_DRIVER: 's3',
        STORAGE_S3_BUCKET: 'files',
        STORAGE_S3_ACCESS_KEY_ID: 'key'
      })
    ).toThrow('must be set together');
  });
});

describe('loadJobServerConfig', () => {
  it('applies defaults without needing the server secrets', () => {
    const config = loadJobServerConfig({});

    expect(config.maxConcurrency).toBe(2);
    expect(config.securityEventRetentionDays).toBe(90);
    expect(config.jobRunRetentionDays).toBe(30);
    expect(config.signalRetentionDays).toBe(730);
  });

  it('reads the key that stored delivery credentials are decrypted with', () => {
    expect(loadJobServerConfig({}).ai.encryption).toBeUndefined();
    expect(loadJobServerConfig({ AI_ENCRYPTION_KEY: 'k'.repeat(32) }).ai.encryption).toEqual({
      key: 'k'.repeat(32),
      salt: 'hyllahq-ai'
    });
  });

  it.each([
    [{ SECURITY_EVENT_RETENTION_DAYS: '0' }, 'SECURITY_EVENT_RETENTION_DAYS'],
    [{ JOB_SERVER_LEASE_DURATION_MS: '1000' }, 'must be greater than']
  ])('rejects %o', (env, message) => {
    expect(() => loadJobServerConfig(env)).toThrow(message);
  });
});

describe('loadWebhookConfig', () => {
  it('allows private networks and plain http outside production only', () => {
    expect(loadWebhookConfig({})).toEqual({
      allowPrivateNetworks: true,
      requireHttps: false,
      timeoutMs: 10_000,
      pollIntervalMs: 2_000,
      disableAfterMs: 72 * 3_600_000,
      deliveryRetentionDays: 30
    });
    expect(loadWebhookConfig({ NODE_ENV: 'production' })).toMatchObject({
      allowPrivateNetworks: false,
      requireHttps: true
    });
    expect(
      loadWebhookConfig({
        NODE_ENV: 'production',
        WEBHOOK_ALLOW_PRIVATE_NETWORKS: 'true'
      }).allowPrivateNetworks
    ).toBe(true);
  });

  it('is part of the server and job server configuration', () => {
    const env = { JWT_SECRET: secret, WEBHOOK_TIMEOUT_MS: '5000' };
    expect(loadServerConfig(env).webhooks.timeoutMs).toBe(5000);
    expect(loadJobServerConfig(env).webhooks.timeoutMs).toBe(5000);
  });

  it.each([
    [{ WEBHOOK_TIMEOUT_MS: '0' }, 'WEBHOOK_TIMEOUT_MS'],
    [{ WEBHOOK_ALLOW_PRIVATE_NETWORKS: 'yes' }, 'WEBHOOK_ALLOW_PRIVATE_NETWORKS']
  ])('rejects %o', (env, message) => {
    expect(() => loadWebhookConfig(env)).toThrow(message);
  });
});

describe('loadEmailConfig', () => {
  const env = { EMAIL_FROM: 'HyllaHQ <hyllahq@example.com>', PUBLIC_APP_URL: 'https://pim.test/' };

  it('is off without a provider', () => {
    expect(loadEmailConfig(env)).toBeUndefined();
  });

  it('reads an SMTP setup', () => {
    expect(
      loadEmailConfig({
        ...env,
        EMAIL_PROVIDER: 'smtp',
        SMTP_HOST: 'smtp.test',
        SMTP_USER: 'user',
        SMTP_PASSWORD: 'secret'
      })
    ).toMatchObject({
      publicAppUrl: 'https://pim.test',
      smtp: { host: 'smtp.test', port: 587, secure: false, auth: { user: 'user', pass: 'secret' } }
    });
  });

  it('refuses a provider with missing settings', () => {
    expect(() => loadEmailConfig({ EMAIL_PROVIDER: 'log' })).toThrow('EMAIL_FROM');
    expect(() => loadEmailConfig({ ...env, EMAIL_PROVIDER: 'resend' })).toThrow('RESEND_API_KEY');
    expect(() => loadEmailConfig({ ...env, EMAIL_PROVIDER: 'smtp' })).toThrow('SMTP_HOST');
  });

  it('refuses the log provider and plain http in production', () => {
    const production = { ...env, NODE_ENV: 'production' };
    expect(() => loadEmailConfig({ ...production, EMAIL_PROVIDER: 'log' })).toThrow('log');
    expect(() =>
      loadEmailConfig({ ...production, EMAIL_PROVIDER: 'log', PUBLIC_APP_URL: 'http://pim.test' })
    ).toThrow('https');
  });
});

describe('loadServerConfig with oidc', () => {
  const env = {
    JWT_SECRET: 'x'.repeat(32),
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://id.example.com',
    OIDC_CLIENT_ID: 'hylla',
    OIDC_CLIENT_SECRET: 'secret',
    PUBLIC_APP_URL: 'https://pim.example.com/'
  };

  it('reads the provider settings', () => {
    expect(loadServerConfig(env).oidc).toEqual({
      issuer: 'https://id.example.com',
      clientId: 'hylla',
      clientSecret: 'secret',
      scopes: 'openid profile email',
      providerName: undefined,
      trustEmail: false,
      publicAppUrl: 'https://pim.example.com'
    });
  });

  it.each(['OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'PUBLIC_APP_URL'])(
    'requires %s',
    name => {
      expect(() => loadServerConfig({ ...env, [name]: '' })).toThrow(name);
    }
  );

  it.each(['OIDC_ISSUER', 'PUBLIC_APP_URL'])('requires https for %s in production', name => {
    const insecure = { ...env, [name]: 'http://id.example.com' };

    expect(() => loadServerConfig(insecure)).not.toThrow();
    expect(() => loadServerConfig({ ...insecure, NODE_ENV: 'production' })).toThrow(
      `${name} must use https`
    );
  });
});

describe('loadExternalConnectorConfig', () => {
  it('allows private networks outside production only, and reads the limits', () => {
    expect(loadExternalConnectorConfig({})).toMatchObject({
      allowPrivateNetworks: true,
      cpuMs: 5_000,
      memoryBytes: 64 * 1024 * 1024
    });
    expect(loadExternalConnectorConfig({ NODE_ENV: 'production' }).allowPrivateNetworks).toBe(
      false
    );
    expect(
      loadExternalConnectorConfig({
        EXTERNAL_CONNECTOR_CPU_MS: '250',
        EXTERNAL_CONNECTOR_MEMORY_MB: '8'
      })
    ).toMatchObject({ cpuMs: 250, memoryBytes: 8 * 1024 * 1024 });
  });

  it('reads the concurrency limits and quotas of a workspace', () => {
    expect(loadExternalConnectorConfig({})).toMatchObject({
      maxConcurrent: 8,
      maxConcurrentPerWorkspace: 2,
      queueTimeoutMs: 30_000
    });
    expect(
      loadExternalConnectorConfig({
        EXTERNAL_CONNECTOR_MAX_CONCURRENT: '3',
        EXTERNAL_CONNECTOR_MAX_CONCURRENT_PER_WORKSPACE: '1',
        EXTERNAL_CONNECTOR_MAX_RUNS_PER_MINUTE: '10',
        EXTERNAL_CONNECTOR_MAX_BUSY_MS_PER_MINUTE: '5000'
      })
    ).toMatchObject({
      maxConcurrent: 3,
      maxConcurrentPerWorkspace: 1,
      maxRunsPerMinute: 10,
      maxBusyMsPerMinute: 5_000
    });
  });
});

describe('loadSetupEnv', () => {
  let directory: string;
  let defaultFile: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'hyllahq-setup-'));
    defaultFile = join(directory, '.env.bootstrap');
  });

  afterEach(() => rmSync(directory, { recursive: true }));

  it('lets options win over the environment, and the environment over the file', () => {
    writeFileSync(
      defaultFile,
      'ADMIN_USERNAME=file\nADMIN_PASSWORD=file-password\nADMIN_EMAIL=file@example.com'
    );
    const env = loadSetupEnv(
      { ADMIN_USERNAME: 'environment', ADMIN_PASSWORD: 'env-password', ADMIN_EMAIL: '' },
      { defaultFile }
    );
    expect(loadAdminConfig(env, { username: 'option' })).toEqual({
      username: 'option',
      password: 'env-password',
      email: 'file@example.com'
    });
  });

  it('finds a named file from where pnpm was started, and reads it instead of the default', () => {
    writeFileSync(defaultFile, 'ADMIN_USERNAME=default');
    writeFileSync(join(directory, 'mine.env'), 'ADMIN_USERNAME=mine');
    const env = loadSetupEnv({ INIT_CWD: directory }, { file: 'mine.env', defaultFile });
    expect(env['ADMIN_USERNAME']).toBe('mine');
  });

  it('needs a named file to exist, but not the default one', () => {
    expect(loadSetupEnv({ A: 'b' }, { defaultFile })).toEqual({ A: 'b' });
    expect(() => loadSetupEnv({ INIT_CWD: directory }, { file: 'none.env' })).toThrow(
      'does not exist'
    );
  });

  it('can leave the default file out', () => {
    writeFileSync(defaultFile, 'ADMIN_USERNAME=file');
    expect(loadSetupEnv({}, { useFile: false, defaultFile })).toEqual({});
    expect(() => loadSetupEnv({}, { useFile: false, file: 'mine.env' })).toThrow('not both');
  });

  it('refuses malformed lines and settings it does not know, without showing values', () => {
    const load = () => loadSetupEnv({}, { defaultFile });
    writeFileSync(defaultFile, 'hunter2');
    expect(load).toThrow('Line 1');
    expect(load).not.toThrow('hunter2');
    writeFileSync(defaultFile, 'DEMO_AI_KEY=hunter2');
    expect(load).toThrow('unknown settings: DEMO_AI_KEY');
    expect(load).not.toThrow('hunter2');
  });
});

describe('loadAdminConfig', () => {
  it('needs a username and a password', () => {
    expect(() => loadAdminConfig({ ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: '' })).toThrow(
      'Provide --username and --password'
    );
  });
});

describe('loadDemoAiConfig', () => {
  it('is null without settings', () => {
    expect(loadDemoAiConfig({ DEMO_AI_PROVIDER: '', OPENAI_API_KEY: 'key' })).toBeNull();
  });

  it('is enabled unless switched off', () => {
    expect(loadDemoAiConfig({ DEMO_AI_PROVIDER: 'openai' })).toMatchObject({
      enabled: true,
      provider: 'openai',
      model: null,
      base_url: null
    });
    expect(
      loadDemoAiConfig({ DEMO_AI_PROVIDER: 'openai', DEMO_AI_ENABLED: 'false' })
    ).toMatchObject({ enabled: false });
  });

  it.each([
    [{ DEMO_AI_API_KEY: 'hunter2' }, 'DEMO_AI_PROVIDER'],
    [{ DEMO_AI_PROVIDER: 'hunter2' }, 'DEMO_AI_PROVIDER'],
    [{ DEMO_AI_PROVIDER: 'openai', DEMO_AI_ENABLED: 'hunter2' }, 'DEMO_AI_ENABLED'],
    [
      { DEMO_AI_PROVIDER: 'openai', DEMO_AI_API_KEY: `hunter2${'x'.repeat(500)}` },
      'DEMO_AI_API_KEY'
    ]
  ])('refuses %o without showing the value', (env, message) => {
    expect(() => loadDemoAiConfig(env)).toThrow(message);
    expect(() => loadDemoAiConfig(env)).not.toThrow('hunter2');
  });
});

describe('DEV_DELIVERY_DIR', () => {
  const loaders = [
    ['server', (env: Record<string, string>) => loadServerConfig({ JWT_SECRET: secret, ...env })],
    ['job server', (env: Record<string, string>) => loadJobServerConfig(env)]
  ] as const;

  it.each(loaders)('is read by the %s', (_name, load) => {
    expect(load({}).devDeliveryDir).toBeUndefined();
    expect(load({ DEV_DELIVERY_DIR: '' }).devDeliveryDir).toBeUndefined();
    expect(load({ DEV_DELIVERY_DIR: '/tmp/deliveries' }).devDeliveryDir).toBe('/tmp/deliveries');
    expect(load({ DEV_DELIVERY_DIR: './data/deliveries' }).devDeliveryDir).toBe(
      resolve(import.meta.dirname, '../data/deliveries')
    );
  });

  it.each(loaders)('is refused in production by the %s', (_name, load) => {
    expect(() => load({ NODE_ENV: 'production', DEV_DELIVERY_DIR: './data' })).toThrow(
      'not allowed in production: DEV_DELIVERY_DIR'
    );
    expect(load({ NODE_ENV: 'production', DEV_DELIVERY_DIR: '' }).devDeliveryDir).toBeUndefined();
  });
});
