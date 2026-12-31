import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import {
  type AiConfigInput,
  aiConfigInputSchema,
  AI_MODEL_PROVIDERS
} from '@hyllahq/api-types/aiContract';
import { z } from 'zod';
import { parseProxyList } from './utils/clientIp';
import { parseEnvFile } from './utils/envFile';

const assetMaxFileBytes = z.coerce
  .number()
  .int()
  .positive()
  .default(200 * 1024 * 1024);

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

const storageEnvSchema = z.discriminatedUnion('STORAGE_DRIVER', [
  z.object({
    NODE_ENV: z.string().default('development'),
    STORAGE_DRIVER: z.literal('fs'),
    STORAGE_FS_PATH: z.string().default('./data/files')
  }),
  z.object({
    NODE_ENV: z.string().default('development'),
    STORAGE_DRIVER: z.literal('memory')
  }),
  z.object({
    NODE_ENV: z.string().default('development'),
    STORAGE_DRIVER: z.literal('s3'),
    STORAGE_S3_BUCKET: z.string({ error: 'STORAGE_S3_BUCKET is required for s3' }).min(1),
    STORAGE_S3_REGION: z.string().default('us-east-1'),
    STORAGE_S3_ENDPOINT: z.url().optional(),
    STORAGE_S3_KEY_PREFIX: z.string().default(''),
    STORAGE_S3_ACCESS_KEY_ID: z.string().optional(),
    STORAGE_S3_SECRET_ACCESS_KEY: z.string().optional(),
    STORAGE_S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).optional(),
    STORAGE_S3_PRESIGN_DOWNLOADS: z.enum(['true', 'false']).default('false'),
    STORAGE_S3_PRESIGN_TTL: durationSchema.prefault('5m')
  })
]);

const serverEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3100),
  AUTH_MODE: z.enum(['local', 'oidc']).default('local'),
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
  DEV_USER_SWITCHER_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'Expected 64 lowercase hexadecimal characters')
    .optional(),
  DEV_USER_SWITCHER_TRUSTED_PROXIES: proxyListSchema.prefault(''),
  IMPORT_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(50 * 1024 * 1024),
  ASSET_MAX_FILE_BYTES: assetMaxFileBytes
});

// Local development conveniences; they must never be switched on in production
const devEnvKeys = [
  'DEV_API_DELAY_MS',
  'DEV_API_DELAY_VARIANCE_MS',
  'DEV_USER_SWITCHER_ENABLED',
  'DEV_USER_SWITCHER_KEY',
  'DEV_USER_SWITCHER_TRUSTED_PROXIES',
  'DEV_DELIVERY_DIR'
];

const devOptionsRefused = (keys: readonly string[]) =>
  new Error(
    `Invalid configuration:\nDevelopment options are not allowed in production: ${keys.join(', ')}`
  );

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
    JOB_RUN_RETENTION_DAYS: positiveInt(30),
    SIGNAL_RETENTION_DAYS: positiveInt(730)
  })
  .refine(env => env.JOB_SERVER_LEASE_DURATION_MS > env.JOB_SERVER_HEARTBEAT_INTERVAL_MS, {
    message: 'JOB_SERVER_LEASE_DURATION_MS must be greater than JOB_SERVER_HEARTBEAT_INTERVAL_MS'
  });

const spellCheckEnvSchema = z
  .object({
    /** `none`, `languagetool` or a plugin's checker; the registry refuses a code it does not know */
    SPELLCHECK_PROVIDER: z.string().default('none'),
    LANGUAGETOOL_URL: z.url().optional(),
    LANGUAGETOOL_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000)
  })
  .refine(env => env.SPELLCHECK_PROVIDER !== 'languagetool' || env.LANGUAGETOOL_URL, {
    message: 'LANGUAGETOOL_URL is required for languagetool'
  });

const webhookEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  WEBHOOK_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
  WEBHOOK_TIMEOUT_MS: positiveInt(10_000),
  WEBHOOK_POLL_INTERVAL_MS: positiveInt(2_000),
  WEBHOOK_DISABLE_AFTER_HOURS: positiveInt(72),
  WEBHOOK_DELIVERY_RETENTION_DAYS: positiveInt(30)
});

const emailEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  EMAIL_PROVIDER: z.enum(['smtp', 'resend', 'log']).optional(),
  EMAIL_FROM: z.string().trim().min(1).optional(),
  PUBLIC_APP_URL: z.url({ protocol: /^https?$/ }).optional(),
  EMAIL_RECIPIENT_DOMAIN_OVERRIDE: z.string().trim().optional(),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: z.enum(['true', 'false']).default('false'),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  RESEND_API_KEY: z.string().trim().optional()
});

const oidcEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  OIDC_ISSUER: z.url({
    protocol: /^https?$/,
    error: 'OIDC_ISSUER is required for oidc and must be a URL'
  }),
  OIDC_CLIENT_ID: z.string({ error: 'OIDC_CLIENT_ID is required' }),
  OIDC_CLIENT_SECRET: z.string({ error: 'OIDC_CLIENT_SECRET is required' }),
  OIDC_SCOPES: z.string().default('openid profile email'),
  OIDC_PROVIDER_NAME: z.string().trim().optional(),
  OIDC_TRUST_EMAIL: z.enum(['true', 'false']).default('false'),
  PUBLIC_APP_URL: z.url({
    protocol: /^https?$/,
    error: 'PUBLIC_APP_URL is required for oidc and must be a URL'
  })
});

type Env = Record<string, string | undefined>;

const aiEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  AI_ENCRYPTION_KEY: z
    .string()
    .min(32, 'AI_ENCRYPTION_KEY must be at least 32 characters')
    .optional(),
  AI_ENCRYPTION_SALT: z.string().default('hyllahq-ai'),
  AI_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  OPENAI_API_KEY: z.string().trim().optional(),
  OPENAI_MODEL: z.string().trim().optional(),
  OPENAI_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  OPENROUTER_API_KEY: z.string().trim().optional(),
  OPENROUTER_MODEL: z.string().trim().optional()
});

// Relative SQLite and file storage paths start here, so that every process uses the same files
const serverPackageDir = resolve(import.meta.dirname, '..');

export type DbConfig =
  { driver: 'sqlite'; path: string } | { driver: 'postgres'; url: string; schema?: string };

export type S3StorageConfig = {
  driver: 's3';
  bucket: string;
  region: string;
  /** For S3-compatible services such as MinIO and Cloudflare R2; unset for AWS S3 */
  endpoint?: string;
  /** Prepended to every key, without leading or trailing slash; empty for none */
  keyPrefix: string;
  /** When unset, the SDK's default credential chain is used */
  credentials?: { accessKeyId: string; secretAccessKey: string };
  forcePathStyle: boolean;
  /** Downloads are redirected to short-lived pre-signed URLs instead of streamed by the server */
  presign: { enabled: boolean; ttlSeconds: number };
};

export type StorageConfig = { driver: 'fs'; path: string } | { driver: 'memory' } | S3StorageConfig;

export type SpellCheckConfig = {
  /** `none`, `languagetool` or the code of a plugin's checker */
  provider: string;
  languageTool?: { url: string; timeoutMs: number };
};

export type EmailConfig = {
  from: string;
  /** Where people reach the web app, without a trailing slash; links in emails start with it. */
  publicAppUrl: string;
  recipientDomainOverride?: string;
} & (
  | { provider: 'log' }
  | { provider: 'resend'; resendApiKey: string }
  | {
      provider: 'smtp';
      smtp: {
        host: string;
        port: number;
        /** Implicit TLS, typically port 465; otherwise STARTTLS is used when offered. */
        secure: boolean;
        auth?: { user: string; pass: string };
      };
    }
);

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  /** Names the sign-in button. */
  providerName?: string;
  /** Treats emails as verified, for providers that do not send `email_verified`. */
  trustEmail: boolean;
  /** Where people reach the web app, without a trailing slash; the redirect URI is under it. */
  publicAppUrl: string;
};

export type ServerConfig = {
  port: number;
  isProduction: boolean;
  authMode: 'local' | 'oidc';
  /** Set when `authMode` is `oidc`. */
  oidc?: OidcConfig;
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
    userSwitcherKey?: string;
    userSwitcherTrustedProxies: string[];
  };
  jwt: {
    secret: string;
    accessExpirySeconds: number;
    refreshExpirySeconds: number;
  };
  /** Imports and exports: the largest file that can be uploaded to import. */
  transfers: { maxFileBytes: number };
  assets: AssetConfig;
  /** Where publicly delivered product image links start, when configured. */
  publicAppUrl?: string | undefined;
  webhooks: WebhookConfig;
  externalConnectors: ExternalConnectorConfig;
  /** The folder the local delivery method writes below; unset when there is no such method. */
  devDeliveryDir?: string | undefined;
  /** Replaces the hosts of Amazon's Selling Partner API, for tests. */
  amazonApiUrl?: string | undefined;
  /** Replaces the Merchant API and the token endpoint of Google, for tests. */
  merchantApiUrl?: string | undefined;
  /** Unset when the audit log keeps changes for good. */
  auditRetentionDays?: number | undefined;
  spellCheck: SpellCheckConfig;
  /** Unset when the server cannot send email: invitations and password resets are then off. */
  email?: EmailConfig;
  ai: AiConfig;
};

/** The installation's AI settings; a workspace can bring its own key and model. */
export type AiConfig = {
  /** Encrypts the API keys workspaces store; without it none can be stored. */
  encryption?: { key: string; salt: string };
  /** Used by workspaces without a key of their own. The key is only sent to this base URL. */
  openai?: { apiKey: string; model?: string; baseUrl?: string };
  openrouter?: { apiKey: string; model?: string };
  /** Whether a workspace's base URL may point at loopback, private and link-local addresses. */
  allowPrivateNetworks: boolean;
  /** Whether a workspace's base URL must use https. */
  requireHttps: boolean;
  timeoutMs: number;
};

export const loadAiConfig = (env: Env): AiConfig => {
  const values = parse(aiEnvSchema, withoutEmpty(env));
  const isProduction = values.NODE_ENV === 'production';
  const allowPrivateNetworks = values.AI_ALLOW_PRIVATE_NETWORKS
    ? values.AI_ALLOW_PRIVATE_NETWORKS === 'true'
    : !isProduction;
  return {
    encryption: values.AI_ENCRYPTION_KEY
      ? { key: values.AI_ENCRYPTION_KEY, salt: values.AI_ENCRYPTION_SALT }
      : undefined,
    openai: values.OPENAI_API_KEY
      ? {
          apiKey: values.OPENAI_API_KEY,
          model: values.OPENAI_MODEL,
          baseUrl: values.OPENAI_BASE_URL
        }
      : undefined,
    openrouter: values.OPENROUTER_API_KEY
      ? { apiKey: values.OPENROUTER_API_KEY, model: values.OPENROUTER_MODEL }
      : undefined,
    allowPrivateNetworks,
    // A model on the own network, as Ollama, is commonly reached without TLS
    requireHttps: isProduction && !allowPrivateNetworks,
    timeoutMs: values.AI_TIMEOUT_MS
  };
};

export const isDevUserSwitcherEnabled = (config: ServerConfig) =>
  !config.isProduction && config.dev.userSwitcherEnabled;

/** Whether invites and password resets can be offered. */
export const isEmailAvailable = (config: ServerConfig) =>
  config.authMode === 'local' && config.email !== undefined;

const assetEnvSchema = z.object({
  ASSET_MAX_FILE_BYTES: assetMaxFileBytes,
  ASSET_FETCH_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
  ASSET_FETCH_TIMEOUT_MS: positiveInt(60_000)
});

/** Assets; read by the API server (uploads) and the job server (fetching from URLs). */
export type AssetConfig = {
  maxFileBytes: number;
  /** Whether imports may fetch from loopback, private and link-local addresses. */
  fetchAllowPrivateNetworks: boolean;
  /** For one file, redirects included. */
  fetchTimeoutMs: number;
};

export const loadAssetConfig = (env: Env): AssetConfig => {
  const values = parse(assetEnvSchema, withoutEmpty(env));
  return {
    maxFileBytes: values.ASSET_MAX_FILE_BYTES,
    fetchAllowPrivateNetworks: values.ASSET_FETCH_ALLOW_PRIVATE_NETWORKS === 'true',
    fetchTimeoutMs: values.ASSET_FETCH_TIMEOUT_MS
  };
};

const externalConnectorEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  EXTERNAL_CONNECTOR_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
  EXTERNAL_CONNECTOR_CPU_MS: positiveInt(5_000),
  EXTERNAL_CONNECTOR_WALL_CLOCK_MS: positiveInt(60_000),
  EXTERNAL_CONNECTOR_MEMORY_MB: positiveInt(64),
  EXTERNAL_CONNECTOR_MAX_FETCHES: positiveInt(20),
  EXTERNAL_CONNECTOR_MAX_PAYLOAD_BYTES: positiveInt(2_000_000),
  EXTERNAL_RULE_CPU_MS: positiveInt(50),
  EXTERNAL_RULE_WALL_CLOCK_MS: positiveInt(250),
  EXTERNAL_CONNECTOR_WARM_EXECUTORS: z.coerce.number().int().min(0).max(16).default(2),
  EXTERNAL_CONNECTOR_MAX_CONCURRENT: positiveInt(8),
  EXTERNAL_CONNECTOR_MAX_CONCURRENT_PER_WORKSPACE: positiveInt(2),
  EXTERNAL_CONNECTOR_QUEUE_TIMEOUT_MS: positiveInt(30_000),
  EXTERNAL_CONNECTOR_MAX_RUNS_PER_MINUTE: positiveInt(600),
  EXTERNAL_CONNECTOR_MAX_BUSY_MS_PER_MINUTE: positiveInt(120_000)
});

/** Limits and network rules of sandboxed external connectors; read by the API and job servers. */
export type ExternalConnectorConfig = {
  /** Whether connectors may reach loopback and private addresses, and use http. */
  allowPrivateNetworks: boolean;
  /** CPU time of the guest per invocation; time spent waiting for requests is not counted. */
  cpuMs: number;
  /** Wall-clock time of one invocation, requests included. */
  wallClockMs: number;
  memoryBytes: number;
  /** Requests a guest may make in one invocation. */
  maxFetches: number;
  /** Bytes of one request body, one response body and the returned page. */
  maxPayloadBytes: number;
  /** Executors kept started and waiting, so that an interactive call does not wait for one. 0 starts one per call. */
  warmExecutors: number;
  /** Executors running at once in one process; further runs wait for a free one. */
  maxConcurrent: number;
  /** Executors running at once for one workspace, so that it cannot starve the others. */
  maxConcurrentPerWorkspace: number;
  /** How long a background run waits for a free executor before it fails and is retried. */
  queueTimeoutMs: number;
  /** Runs one workspace may start in a minute. */
  maxRunsPerMinute: number;
  /** Time the executors of one workspace may be busy in a minute. */
  maxBusyMsPerMinute: number;
  /** Budgets of a rule, which runs inside a write and so gets far less than a connector. */
  rule: { cpuMs: number; wallClockMs: number };
};

export const loadExternalConnectorConfig = (env: Env): ExternalConnectorConfig => {
  const values = parse(externalConnectorEnvSchema, withoutEmpty(env));
  return {
    allowPrivateNetworks: values.EXTERNAL_CONNECTOR_ALLOW_PRIVATE_NETWORKS
      ? values.EXTERNAL_CONNECTOR_ALLOW_PRIVATE_NETWORKS === 'true'
      : values.NODE_ENV !== 'production',
    cpuMs: values.EXTERNAL_CONNECTOR_CPU_MS,
    wallClockMs: values.EXTERNAL_CONNECTOR_WALL_CLOCK_MS,
    memoryBytes: values.EXTERNAL_CONNECTOR_MEMORY_MB * 1024 * 1024,
    maxFetches: values.EXTERNAL_CONNECTOR_MAX_FETCHES,
    maxPayloadBytes: values.EXTERNAL_CONNECTOR_MAX_PAYLOAD_BYTES,
    warmExecutors: values.EXTERNAL_CONNECTOR_WARM_EXECUTORS,
    maxConcurrent: values.EXTERNAL_CONNECTOR_MAX_CONCURRENT,
    maxConcurrentPerWorkspace: values.EXTERNAL_CONNECTOR_MAX_CONCURRENT_PER_WORKSPACE,
    queueTimeoutMs: values.EXTERNAL_CONNECTOR_QUEUE_TIMEOUT_MS,
    maxRunsPerMinute: values.EXTERNAL_CONNECTOR_MAX_RUNS_PER_MINUTE,
    maxBusyMsPerMinute: values.EXTERNAL_CONNECTOR_MAX_BUSY_MS_PER_MINUTE,
    rule: { cpuMs: values.EXTERNAL_RULE_CPU_MS, wallClockMs: values.EXTERNAL_RULE_WALL_CLOCK_MS }
  };
};

const loadAmazonApiUrl = (env: Env) => env['AMAZON_SP_API_URL']?.replace(/\/+$/, '') || undefined;

const amazonSandboxEnvSchema = z.object({
  AMAZON_SANDBOX_CLIENT_ID: z.string(),
  AMAZON_SANDBOX_CLIENT_SECRET: z.string(),
  AMAZON_SANDBOX_REFRESH_TOKEN: z.string()
});

/** The credential of a sandbox application, only for checking the connector against Amazon. */
export const loadAmazonSandboxConfig = (env: Env) => {
  const values = parse(amazonSandboxEnvSchema, withoutEmpty(env));
  return {
    clientId: values.AMAZON_SANDBOX_CLIENT_ID,
    clientSecret: values.AMAZON_SANDBOX_CLIENT_SECRET,
    refreshToken: values.AMAZON_SANDBOX_REFRESH_TOKEN
  };
};

const devDeliveryEnvSchema = z.object({
  NODE_ENV: z.string().default('development'),
  DEV_DELIVERY_DIR: z.string().optional()
});

/** Read by the API server, to know whether to offer it, and by the job server, which writes. */
const loadDevDeliveryDir = (env: Env) => {
  const values = parse(devDeliveryEnvSchema, withoutEmpty(env));
  if (values.DEV_DELIVERY_DIR === undefined) return undefined;
  if (values.NODE_ENV === 'production') throw devOptionsRefused(['DEV_DELIVERY_DIR']);
  return resolve(serverPackageDir, values.DEV_DELIVERY_DIR);
};

const loadMerchantApiUrl = (env: Env) =>
  env['GOOGLE_MERCHANT_API_URL']?.replace(/\/+$/, '') || undefined;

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

const pluginConfigSchema = z
  .string()
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({ code: 'custom', message: 'PLUGIN_CONFIG is not valid JSON' });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string(), z.unknown()));

/** The settings of the installed plugins by plugin code; each plugin checks its own. */
export const loadPluginConfig = (env: Env): Record<string, unknown> =>
  env['PLUGIN_CONFIG'] ? parse(pluginConfigSchema, env['PLUGIN_CONFIG']) : {};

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

export const loadSpellCheckConfig = (env: Env): SpellCheckConfig => {
  const values = parse(spellCheckEnvSchema, withoutEmpty(env));
  if (values.SPELLCHECK_PROVIDER !== 'languagetool') {
    return { provider: values.SPELLCHECK_PROVIDER };
  }
  return {
    provider: values.SPELLCHECK_PROVIDER,
    languageTool: {
      url: values.LANGUAGETOOL_URL!.replace(/\/+$/, ''),
      timeoutMs: values.LANGUAGETOOL_TIMEOUT_MS
    }
  };
};

/** Read by the API server, to know what it can offer, and by the job server, which sends. */
export const loadEmailConfig = (env: Env): EmailConfig | undefined => {
  const values = parse(emailEnvSchema, withoutEmpty(env));
  const provider = values.EMAIL_PROVIDER;
  if (provider === undefined) return undefined;

  const invalid = (message: string) => new Error(`Invalid configuration:\n${message}`);
  const isProduction = values.NODE_ENV === 'production';
  if (!values.EMAIL_FROM) throw invalid('EMAIL_FROM is required to send email');
  if (!values.PUBLIC_APP_URL) throw invalid('PUBLIC_APP_URL is required to send email');
  if (isProduction && !values.PUBLIC_APP_URL.startsWith('https:')) {
    throw invalid('PUBLIC_APP_URL must use https in production');
  }
  const shared = {
    from: values.EMAIL_FROM,
    publicAppUrl: values.PUBLIC_APP_URL.replace(/\/+$/, ''),
    recipientDomainOverride: values.EMAIL_RECIPIENT_DOMAIN_OVERRIDE?.replace(/^@/, '')
  };

  if (provider === 'log') {
    // It writes usable sign-in links to the log
    if (isProduction) throw invalid('EMAIL_PROVIDER=log is not allowed in production');
    return { ...shared, provider };
  }
  if (provider === 'resend') {
    if (!values.RESEND_API_KEY) throw invalid('RESEND_API_KEY is required for resend');
    return { ...shared, provider, resendApiKey: values.RESEND_API_KEY };
  }
  if (!values.SMTP_HOST) throw invalid('SMTP_HOST is required for smtp');
  const { SMTP_USER: user, SMTP_PASSWORD: pass } = values;
  if ((user === undefined) !== (pass === undefined)) {
    throw invalid('SMTP_USER and SMTP_PASSWORD must be set together');
  }
  return {
    ...shared,
    provider,
    smtp: {
      host: values.SMTP_HOST,
      port: values.SMTP_PORT,
      secure: values.SMTP_SECURE === 'true',
      auth: user !== undefined && pass !== undefined ? { user, pass } : undefined
    }
  };
};

const loadOidcConfig = (env: Env): OidcConfig => {
  const values = parse(oidcEnvSchema, withoutEmpty(env));
  if (values.NODE_ENV === 'production') {
    for (const key of ['OIDC_ISSUER', 'PUBLIC_APP_URL'] as const) {
      if (!values[key].startsWith('https:')) {
        throw new Error(`Invalid configuration:\n${key} must use https in production`);
      }
    }
  }
  return {
    issuer: values.OIDC_ISSUER,
    clientId: values.OIDC_CLIENT_ID,
    clientSecret: values.OIDC_CLIENT_SECRET,
    scopes: values.OIDC_SCOPES,
    providerName: values.OIDC_PROVIDER_NAME,
    trustEmail: values.OIDC_TRUST_EMAIL === 'true',
    publicAppUrl: values.PUBLIC_APP_URL.replace(/\/+$/, '')
  };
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
  const present = withoutEmpty(env);
  const values = parse(storageEnvSchema, {
    ...present,
    STORAGE_DRIVER: present['STORAGE_DRIVER'] ?? 'fs'
  });
  if (values.STORAGE_DRIVER === 's3') {
    const { STORAGE_S3_ACCESS_KEY_ID: accessKeyId, STORAGE_S3_SECRET_ACCESS_KEY: secretAccessKey } =
      values;
    if ((accessKeyId === undefined) !== (secretAccessKey === undefined)) {
      throw new Error(
        'Invalid configuration:\nSTORAGE_S3_ACCESS_KEY_ID and STORAGE_S3_SECRET_ACCESS_KEY must be set together'
      );
    }
    return {
      driver: 's3',
      bucket: values.STORAGE_S3_BUCKET,
      region: values.STORAGE_S3_REGION,
      endpoint: values.STORAGE_S3_ENDPOINT,
      keyPrefix: values.STORAGE_S3_KEY_PREFIX.replace(/^\/+|\/+$/g, ''),
      credentials:
        accessKeyId !== undefined && secretAccessKey !== undefined
          ? { accessKeyId, secretAccessKey }
          : undefined,
      // MinIO and most compatible services need path-style addressing
      forcePathStyle:
        values.STORAGE_S3_FORCE_PATH_STYLE !== undefined
          ? values.STORAGE_S3_FORCE_PATH_STYLE === 'true'
          : values.STORAGE_S3_ENDPOINT !== undefined,
      presign: {
        enabled: values.STORAGE_S3_PRESIGN_DOWNLOADS === 'true',
        ttlSeconds: values.STORAGE_S3_PRESIGN_TTL
      }
    };
  }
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
    throw devOptionsRefused(usedDevKeys);
  }
  const userSwitcherEnabled = values.DEV_USER_SWITCHER_ENABLED === 'true';
  if (userSwitcherEnabled && !values.DEV_USER_SWITCHER_KEY) {
    throw new Error(
      'Invalid configuration:\nDEV_USER_SWITCHER_KEY is required when the dev user switcher is enabled'
    );
  }
  return {
    port: values.PORT,
    isProduction,
    authMode: values.AUTH_MODE,
    oidc: values.AUTH_MODE === 'oidc' ? loadOidcConfig(env) : undefined,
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
      userSwitcherEnabled,
      userSwitcherKey: values.DEV_USER_SWITCHER_KEY,
      userSwitcherTrustedProxies: values.DEV_USER_SWITCHER_TRUSTED_PROXIES
    },
    jwt: {
      secret: values.JWT_SECRET,
      accessExpirySeconds: values.JWT_ACCESS_TOKEN_EXPIRY,
      refreshExpirySeconds: values.JWT_REFRESH_TOKEN_EXPIRY
    },
    transfers: { maxFileBytes: values.IMPORT_MAX_FILE_BYTES },
    assets: loadAssetConfig(env),
    publicAppUrl: loadPublicAppUrl(env),
    webhooks: loadWebhookConfig(env),
    externalConnectors: loadExternalConnectorConfig(env),
    devDeliveryDir: loadDevDeliveryDir(env),
    amazonApiUrl: loadAmazonApiUrl(env),
    merchantApiUrl: loadMerchantApiUrl(env),
    auditRetentionDays: loadAuditRetentionDays(env),
    spellCheck: loadSpellCheckConfig(env),
    email: loadEmailConfig(env),
    ai: loadAiConfig(env)
  };
};

const auditEnvSchema = z.object({
  AUDIT_RETENTION_DAYS: z.coerce.number().int().positive().optional()
});

/** How long the audit log keeps changes; unset keeps them for good. */
export const loadAuditRetentionDays = (env: Env) =>
  parse(auditEnvSchema, withoutEmpty(env)).AUDIT_RETENTION_DAYS;

const publicAppEnvSchema = z.object({
  PUBLIC_APP_URL: z.url({ protocol: /^https?$/ }).optional()
});

/** Where the app is reached from outside, which links to public images start with. */
const loadPublicAppUrl = (env: Env) =>
  parse(publicAppEnvSchema, withoutEmpty(env)).PUBLIC_APP_URL?.replace(/\/+$/, '');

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
    signalRetentionDays: values.SIGNAL_RETENTION_DAYS,
    auditRetentionDays: loadAuditRetentionDays(env),
    assets: loadAssetConfig(env),
    webhooks: loadWebhookConfig(env),
    externalConnectors: loadExternalConnectorConfig(env),
    devDeliveryDir: loadDevDeliveryDir(env),
    amazonApiUrl: loadAmazonApiUrl(env),
    merchantApiUrl: loadMerchantApiUrl(env),
    spellCheck: loadSpellCheckConfig(env),
    email: loadEmailConfig(env),
    ai: loadAiConfig(env),
    publicAppUrl: loadPublicAppUrl(env)
  };
};

const adminEnvSchema = z.object({
  ADMIN_USERNAME: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_EMAIL: z.string().optional()
});

const providerNames = AI_MODEL_PROVIDERS.join(' or ');

const demoAiEnvSchema = z.object({
  DEMO_AI_PROVIDER: z.enum(AI_MODEL_PROVIDERS, {
    error: `DEMO_AI_PROVIDER must be ${providerNames} when any DEMO_AI_ setting is given`
  }),
  DEMO_AI_MODEL: aiConfigInputSchema.shape.model.unwrap().optional(),
  DEMO_AI_BASE_URL: aiConfigInputSchema.shape.base_url.unwrap().optional(),
  DEMO_AI_API_KEY: z.string().trim().min(1).max(500).optional(),
  DEMO_AI_ENABLED: z.enum(['true', 'false']).default('true')
});

const adminKeys = Object.keys(adminEnvSchema.shape);
const demoAiKeys = Object.keys(demoAiEnvSchema.shape);
const setupKeys = [...adminKeys, ...demoAiKeys];

/** Read by `bootstrap` and `create-admin` when it exists. */
const defaultSetupFile = resolve(serverPackageDir, '.env.bootstrap');

export type SetupFileOptions = {
  /** Relative to where pnpm was started; it must exist. */
  file?: string | undefined;
  /** False to not read the default file either. */
  useFile?: boolean;
  defaultFile?: string;
};

/** The environment, completed by the settings of the setup file: the environment wins. */
export const loadSetupEnv = (
  env: Env,
  { file, useFile = true, defaultFile = defaultSetupFile }: SetupFileOptions = {}
): Env => {
  if (!useFile) {
    if (file !== undefined) throw new Error('Provide --setup-file or --no-setup-file, not both');
    return env;
  }
  if (file === '') throw new Error('Provide the path of a file with --setup-file');
  // pnpm runs the scripts in the package, and keeps the caller's directory in INIT_CWD
  const path = file === undefined ? defaultFile : resolve(env['INIT_CWD'] ?? process.cwd(), file);
  if (!existsSync(path)) {
    if (file === undefined) return env;
    throw new Error(`The setup file ${path} does not exist`);
  }

  let settings: Record<string, string>;
  try {
    settings = parseEnvFile(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read the setup file ${path}: ${(error as Error).message}`);
  }
  const unknown = Object.keys(settings).filter(key => !setupKeys.includes(key));
  if (unknown.length > 0) {
    throw new Error(
      `The setup file ${path} has unknown settings: ${unknown.join(', ')}. It takes ${setupKeys.join(', ')}; other configuration belongs in packages/server/.env`
    );
  }
  return { ...withoutEmpty(settings), ...withoutEmpty(env) };
};

/** The first admin user; command-line options win over the environment. */
export const loadAdminConfig = (
  env: Env,
  options: { username?: string; password?: string; email?: string } = {}
) => {
  const values = parse(adminEnvSchema, withoutEmpty(env));
  const username = options.username ?? values.ADMIN_USERNAME;
  const password = options.password ?? values.ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error(
      'Provide --username and --password, or set ADMIN_USERNAME and ADMIN_PASSWORD in the environment or a setup file'
    );
  }
  return { username, password, email: options.email ?? values.ADMIN_EMAIL };
};

/** The AI settings bootstrap gives the demo workspace; null when none are given. */
export const loadDemoAiConfig = (env: Env): AiConfigInput | null => {
  const given = withoutEmpty(env);
  if (!demoAiKeys.some(key => given[key] !== undefined)) return null;
  const values = parse(demoAiEnvSchema, given);
  return {
    enabled: values.DEMO_AI_ENABLED === 'true',
    provider: values.DEMO_AI_PROVIDER,
    api_key: values.DEMO_AI_API_KEY,
    base_url: values.DEMO_AI_BASE_URL ?? null,
    model: values.DEMO_AI_MODEL ?? null,
    temperature: null,
    system_prompt: null
  };
};
