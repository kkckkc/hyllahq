import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { z } from 'zod';
import { parseProxyList } from './utils/clientIp';

const durationSchema = z
  .string()
  .regex(/^[1-9]\d*[smhd]$/, 'Expected a duration such as 30m, 1h or 7d')
  .transform(value => {
    const seconds = { s: 1, m: 60, h: 3600, d: 86400 }[value.slice(-1) as 's' | 'm' | 'h' | 'd'];
    return Number(value.slice(0, -1)) * seconds;
  });

const proxyListSchema = z.string().transform((value, context) => {
  const entries = value
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);
  try {
    parseProxyList(entries);
  } catch (error) {
    context.addIssue({ code: 'custom', message: (error as Error).message });
  }
  return entries;
});

const dbEnvSchema = z.discriminatedUnion('DB_DRIVER', [
  z.object({
    DB_DRIVER: z.literal('sqlite'),
    SQLITE_PATH: z.string().default('./data/hyllahq.db')
  }),
  z.object({
    DB_DRIVER: z.literal('postgres'),
    DATABASE_URL: z.string({ error: 'DATABASE_URL is required for postgres' }).min(1)
  })
]);

const storageEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  STORAGE_DRIVER: z.enum(['fs', 'memory']).default('fs'),
  STORAGE_FS_PATH: z.string().default('./data/files')
});

const serverEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3100),
  AUTH_MODE: z.enum(['local']).default('local'),
  JWT_SECRET: z
    .string({ error: 'JWT_SECRET is required' })
    .min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ACCESS_TOKEN_EXPIRY: durationSchema.prefault('1h'),
  JWT_REFRESH_TOKEN_EXPIRY: durationSchema.prefault('7d'),
  TRUSTED_PROXIES: proxyListSchema.prefault(''),
  WEB_DIST_DIR: z.string().optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  LOG_FORMAT: z.enum(['json', 'text']).optional(),
  METRICS_ENABLED: z.enum(['true', 'false']).optional(),
  METRICS_TOKEN: z.string().min(16, 'METRICS_TOKEN must be at least 16 characters').optional(),
  DEV_API_DELAY_MS: z.coerce.number().int().min(0).default(0),
  DEV_API_DELAY_VARIANCE_MS: z.coerce.number().int().min(0).default(0),
  DEV_USER_SWITCHER_ENABLED: z.enum(['true', 'false']).default('false'),
  IMPORT_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(50 * 1024 * 1024),
  ASSET_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(200 * 1024 * 1024)
});

// Local development conveniences; they must never be switched on in production
const devEnvKeys = ['DEV_API_DELAY_MS', 'DEV_API_DELAY_VARIANCE_MS', 'DEV_USER_SWITCHER_ENABLED'];

const positiveInt = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const jobServerEnvSchema = z
  .object({
    JOB_SERVER_ID: z.string().default(hostname()),
    JOB_SERVER_NAME: z.string().default(hostname()),
    JOB_SERVER_MAX_CONCURRENCY: positiveInt(2),
    JOB_SERVER_POLL_INTERVAL_MS: positiveInt(1_000),
    JOB_SERVER_LEASE_DURATION_MS: positiveInt(30_000),
    JOB_SERVER_HEARTBEAT_INTERVAL_MS: positiveInt(5_000),
    JOB_SERVER_PING_INTERVAL_MS: positiveInt(30_000),
    JOB_SERVER_JOB_TIMEOUT_MS: positiveInt(600_000),
    JOB_SERVER_SHUTDOWN_TIMEOUT_MS: positiveInt(30_000),
    SECURITY_EVENT_RETENTION_DAYS: positiveInt(90),
    JOB_RUN_RETENTION_DAYS: positiveInt(30)
  })
  .refine(env => env.JOB_SERVER_LEASE_DURATION_MS > env.JOB_SERVER_HEARTBEAT_INTERVAL_MS, {
    message: 'JOB_SERVER_LEASE_DURATION_MS must be greater than JOB_SERVER_HEARTBEAT_INTERVAL_MS'
  });

const webhookEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  WEBHOOK_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
  WEBHOOK_TIMEOUT_MS: positiveInt(10_000),
  WEBHOOK_POLL_INTERVAL_MS: positiveInt(2_000),
  WEBHOOK_DISABLE_AFTER_HOURS: positiveInt(72),
  WEBHOOK_DELIVERY_RETENTION_DAYS: positiveInt(30)
});

type Env = Record<string, string | undefined>;

// Relative SQLite and file storage paths start here, so that every process uses the same files
const serverPackageDir = resolve(import.meta.dirname, '..');

export type DbConfig =
  | { driver: 'sqlite'; path: string }
  | { driver: 'postgres'; url: string; schema?: string };

export type StorageConfig = { driver: 'fs'; path: string } | { driver: 'memory' };

export type ServerConfig = {
  port: number;
  isProduction: boolean;
  authMode: 'local';
  trustedProxies: string[];
  /** Directory with the built web app, served by the server when set */
  webDistDir?: string;
  logging: {
    level: 'debug' | 'info' | 'warn' | 'error';
    format: 'json' | 'text';
  };
  /** The /metrics endpoint; when a token is set, it must be presented as a bearer token */
  metrics: { enabled: boolean; token?: string };
  dev: {
    apiDelayMs: number;
    apiDelayVarianceMs: number;
    userSwitcherEnabled: boolean;
  };
  jwt: {
    secret: string;
    accessExpirySeconds: number;
    refreshExpirySeconds: number;
  };
  /** Imports and exports: the largest file that can be uploaded to import. */
  transfers: { maxFileBytes: number };
  assets: { maxFileBytes: number };
  webhooks: WebhookConfig;
};

/** How webhooks are delivered; read by the API server (tests, checks) and the job server. */
export type WebhookConfig = {
  /** Whether URLs may point at loopback, private and link-local addresses. */
  allowPrivateNetworks: boolean;
  /** Whether URLs must use https: in production. */
  requireHttps: boolean;
  timeoutMs: number;
  pollIntervalMs: number;
  /** How long a webhook may keep failing before delivery stops until it is resumed. */
  disableAfterMs: number;
  deliveryRetentionDays: number;
};

export const loadWebhookConfig = (env: Env): WebhookConfig => {
  const values = parse(webhookEnvSchema, withoutEmpty(env));
  const isProduction = values.NODE_ENV === 'production';
  return {
    allowPrivateNetworks: values.WEBHOOK_ALLOW_PRIVATE_NETWORKS
      ? values.WEBHOOK_ALLOW_PRIVATE_NETWORKS === 'true'
      : !isProduction,
    requireHttps: isProduction,
    timeoutMs: values.WEBHOOK_TIMEOUT_MS,
    pollIntervalMs: values.WEBHOOK_POLL_INTERVAL_MS,
    disableAfterMs: values.WEBHOOK_DISABLE_AFTER_HOURS * 3_600_000,
    deliveryRetentionDays: values.WEBHOOK_DELIVERY_RETENTION_DAYS
  };
};

// Empty values, as in a freshly copied .env.example, count as unset
const withoutEmpty = (env: Env): Env =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));

const parse = <T>(schema: z.ZodType<T>, env: unknown): T => {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
};

export const loadDbConfig = (env: Env): DbConfig => {
  const values = withoutEmpty(env);
  const db = parse(dbEnvSchema, {
    ...values,
    DB_DRIVER: values['DB_DRIVER'] ?? 'sqlite'
  });
  return db.DB_DRIVER === 'sqlite'
    ? {
        driver: 'sqlite',
        path:
          db.SQLITE_PATH === ':memory:' ? db.SQLITE_PATH : resolve(serverPackageDir, db.SQLITE_PATH)
      }
    : { driver: 'postgres', url: db.DATABASE_URL };
};

export const loadStorageConfig = (env: Env): StorageConfig => {
  const values = parse(storageEnvSchema, withoutEmpty(env));
  if (values.STORAGE_DRIVER === 'memory') {
    // Files would vanish on restart and the job server could not see them
    if (values.NODE_ENV === 'production') {
      throw new Error('Invalid configuration:\nSTORAGE_DRIVER=memory is not allowed in production');
    }
    return { driver: 'memory' };
  }
  return {
    driver: 'fs',
    path: resolve(serverPackageDir, values.STORAGE_FS_PATH)
  };
};

export const loadServerConfig = (env: Env): ServerConfig => {
  const present = withoutEmpty(env);
  const values = parse(serverEnvSchema, present);
  const isProduction = values.NODE_ENV === 'production';
  const usedDevKeys = devEnvKeys.filter(key => key in present);
  if (isProduction && usedDevKeys.length > 0) {
    throw new Error(
      `Invalid configuration:\nDevelopment options are not allowed in production: ${usedDevKeys.join(', ')}`
    );
  }
  return {
    port: values.PORT,
    isProduction,
    authMode: values.AUTH_MODE,
    trustedProxies: values.TRUSTED_PROXIES,
    webDistDir: values.WEB_DIST_DIR ? resolve(values.WEB_DIST_DIR) : undefined,
    logging: {
      level: values.LOG_LEVEL,
      format: values.LOG_FORMAT ?? (isProduction ? 'json' : 'text')
    },
    metrics: {
      enabled: values.METRICS_ENABLED
        ? values.METRICS_ENABLED === 'true'
        : values.METRICS_TOKEN !== undefined || !isProduction,
      token: values.METRICS_TOKEN
    },
    dev: {
      apiDelayMs: values.DEV_API_DELAY_MS,
      apiDelayVarianceMs: values.DEV_API_DELAY_VARIANCE_MS,
      userSwitcherEnabled: values.DEV_USER_SWITCHER_ENABLED === 'true'
    },
    jwt: {
      secret: values.JWT_SECRET,
      accessExpirySeconds: values.JWT_ACCESS_TOKEN_EXPIRY,
      refreshExpirySeconds: values.JWT_REFRESH_TOKEN_EXPIRY
    },
    transfers: { maxFileBytes: values.IMPORT_MAX_FILE_BYTES },
    assets: { maxFileBytes: values.ASSET_MAX_FILE_BYTES },
    webhooks: loadWebhookConfig(env)
  };
};

export type JobServerConfig = ReturnType<typeof loadJobServerConfig>;

export const loadJobServerConfig = (env: Env) => {
  const values = parse(jobServerEnvSchema, withoutEmpty(env));
  return {
    id: values.JOB_SERVER_ID,
    name: values.JOB_SERVER_NAME,
    maxConcurrency: values.JOB_SERVER_MAX_CONCURRENCY,
    pollIntervalMs: values.JOB_SERVER_POLL_INTERVAL_MS,
    leaseDurationMs: values.JOB_SERVER_LEASE_DURATION_MS,
    heartbeatIntervalMs: values.JOB_SERVER_HEARTBEAT_INTERVAL_MS,
    pingIntervalMs: values.JOB_SERVER_PING_INTERVAL_MS,
    jobTimeoutMs: values.JOB_SERVER_JOB_TIMEOUT_MS,
    shutdownTimeoutMs: values.JOB_SERVER_SHUTDOWN_TIMEOUT_MS,
    securityEventRetentionDays: values.SECURITY_EVENT_RETENTION_DAYS,
    jobRunRetentionDays: values.JOB_RUN_RETENTION_DAYS,
    webhooks: loadWebhookConfig(env)
  };
};
