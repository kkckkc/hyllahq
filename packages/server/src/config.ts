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
  SECURITY_EVENT_RETENTION_DAYS: z.coerce.number().int().positive().default(90)
});

type Env = Record<string, string | undefined>;

export type DbConfig =
  | { driver: 'sqlite'; path: string }
  | { driver: 'postgres'; url: string; schema?: string };

export type ServerConfig = {
  port: number;
  isProduction: boolean;
  authMode: 'local';
  trustedProxies: string[];
  securityEventRetentionDays: number;
  jwt: { secret: string; accessExpirySeconds: number; refreshExpirySeconds: number };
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
  const db = parse(dbEnvSchema, { ...values, DB_DRIVER: values['DB_DRIVER'] ?? 'sqlite' });
  return db.DB_DRIVER === 'sqlite'
    ? { driver: 'sqlite', path: db.SQLITE_PATH }
    : { driver: 'postgres', url: db.DATABASE_URL };
};

export const loadServerConfig = (env: Env): ServerConfig => {
  const values = parse(serverEnvSchema, withoutEmpty(env));
  return {
    port: values.PORT,
    isProduction: values.NODE_ENV === 'production',
    authMode: values.AUTH_MODE,
    trustedProxies: values.TRUSTED_PROXIES,
    securityEventRetentionDays: values.SECURITY_EVENT_RETENTION_DAYS,
    jwt: {
      secret: values.JWT_SECRET,
      accessExpirySeconds: values.JWT_ACCESS_TOKEN_EXPIRY,
      refreshExpirySeconds: values.JWT_REFRESH_TOKEN_EXPIRY
    }
  };
};
