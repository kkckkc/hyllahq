import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app';
import { argon2PasswordHasher } from './auth/argon2PasswordHasher';
import { createAuthProvider } from './auth/authProviderRegistry';
import { createJwtTokenService } from './auth/jwtTokenService';
import { loadServerConfig } from './config';
import type { DatabaseAdapter } from './db/database';
import { createDatabase } from './db/factory';
import { configureLogger } from './utils/logger';
import { routeLabel } from './utils/metrics';

const baseEnv = { JWT_SECRET: 'x'.repeat(32) };

let db: DatabaseAdapter;

const build = (env: Record<string, string> = {}, readiness = { shuttingDown: false }) => {
  const config = loadServerConfig({ ...baseEnv, ...env });
  return createApp({
    db,
    config,
    readiness,
    passwordHasher: argon2PasswordHasher,
    authProvider: createAuthProvider('local', {
      db,
      passwordHasher: argon2PasswordHasher
    }),
    tokenService: createJwtTokenService(config.jwt)
  });
};

beforeEach(async () => {
  db = await createDatabase({ driver: 'sqlite', path: ':memory:' });
});

afterEach(() => {
  vi.restoreAllMocks();
  configureLogger({ level: 'silent', format: 'text' });
  return db.core.close();
});

describe('request ids', () => {
  it('generates an id and returns it as a header', async () => {
    const response = await build().request('/api/health');
    expect(response.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reuses a well-formed incoming id and replaces a malformed one', async () => {
    const app = build();
    const kept = await app.request('/api/health', {
      headers: { 'x-request-id': 'abc-12345' }
    });
    expect(kept.headers.get('x-request-id')).toBe('abc-12345');
    const replaced = await app.request('/api/health', {
      headers: { 'x-request-id': 'bad id!' }
    });
    expect(replaced.headers.get('x-request-id')).not.toBe('bad id!');
  });

  it('logs one JSON access line carrying the request id', async () => {
    configureLogger({ format: 'json', level: 'info' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const response = await build().request('/api/auth/config', {
      headers: { 'x-request-id': 'req-123456' }
    });
    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      ns: 'http',
      requestId: 'req-123456',
      context: {
        method: 'GET',
        path: '/api/auth/config',
        status: response.status
      }
    });
  });

  it('does not log health probes', async () => {
    configureLogger({ format: 'json' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await build().request('/healthz');
    expect(log).not.toHaveBeenCalled();
  });
});

describe('health endpoints', () => {
  it('reports liveness without authentication', async () => {
    const response = await build().request('/healthz');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('reports readiness when the database answers', async () => {
    const response = await build().request('/readyz');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      checks: { database: 'ok' }
    });
  });

  it('reports unavailable when the database ping fails', async () => {
    vi.spyOn(db.core, 'ping').mockRejectedValue(new Error('down'));
    const response = await build().request('/readyz');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      checks: { database: 'unavailable' }
    });
  });

  it('reports unavailable while shutting down', async () => {
    const readiness = { shuttingDown: false };
    const app = build({}, readiness);
    readiness.shuttingDown = true;
    expect((await app.request('/readyz')).status).toBe(503);
    expect((await app.request('/healthz')).status).toBe(200);
  });
});

describe('metrics', () => {
  it('exposes request counts in the Prometheus format', async () => {
    const app = build();
    await app.request('/api/health');
    const response = await app.request('/metrics');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const text = await response.text();
    expect(text).toContain('http_requests_total{method="GET",route="/api/health",status="200"} 1');
    expect(text).toContain('http_request_duration_seconds_count{method="GET",route="/api/health"');
    expect(text).toContain('process_resident_memory_bytes');
  });

  it('requires the bearer token when one is configured', async () => {
    const token = 'm'.repeat(20);
    const app = build({ METRICS_TOKEN: token });
    expect((await app.request('/metrics')).status).toBe(401);
    const wrong = await app.request('/metrics', {
      headers: { authorization: 'Bearer nope' }
    });
    expect(wrong.status).toBe(401);
    const ok = await app.request('/metrics', {
      headers: { authorization: `Bearer ${token}` }
    });
    expect(ok.status).toBe(200);
  });

  it('is disabled by default in production', async () => {
    const app = build({ NODE_ENV: 'production' });
    expect((await app.request('/metrics')).status).toBe(401);
  });

  it('collapses ids in route labels', () => {
    expect(routeLabel('/api/entities/123456')).toBe('/api/entities/:id');
    expect(routeLabel('/api/entities/0b9f6d3e-1c2a-4b5d-8e7f-aabbccddeeff')).toBe(
      '/api/entities/:id'
    );
    expect(routeLabel('/some/page')).toBe('static');
  });
});

describe('configuration', () => {
  it('defaults to JSON logs in production and text elsewhere', () => {
    expect(loadServerConfig({ ...baseEnv, NODE_ENV: 'production' }).logging.format).toBe('json');
    expect(loadServerConfig(baseEnv).logging.format).toBe('text');
    expect(loadServerConfig({ ...baseEnv, LOG_FORMAT: 'json' }).logging.format).toBe('json');
  });

  it('rejects a short metrics token', () => {
    expect(() => loadServerConfig({ ...baseEnv, METRICS_TOKEN: 'short' })).toThrow('METRICS_TOKEN');
  });
});
