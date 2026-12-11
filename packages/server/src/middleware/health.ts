import { timingSafeEqual } from 'node:crypto';
import { defineHandler } from 'h3';
import type { DatabaseAdapter } from '../db/database';
import type { Metrics } from '../utils/metrics';

const READINESS_TIMEOUT_MS = 2_000;

export type ReadinessState = { shuttingDown: boolean };

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });

const withTimeout = async (promise: Promise<unknown>, ms: number) => {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), ms);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** Liveness: the process is up and serving requests. Deliberately checks nothing else. */
export const createLivenessHandler = () =>
  defineHandler(event => {
    if (event.url.pathname !== '/healthz') return undefined;
    return json({ status: 'ok' }, 200);
  });

/** Readiness: the instance can serve traffic, that is, the database answers. */
export const createReadinessHandler = (db: DatabaseAdapter, state: ReadinessState) =>
  defineHandler(async event => {
    if (event.url.pathname !== '/readyz') return undefined;
    if (state.shuttingDown) {
      return json({ status: 'unavailable', checks: { shutdown: 'in progress' } }, 503);
    }
    try {
      await withTimeout(db.core.ping(), READINESS_TIMEOUT_MS);
      return json({ status: 'ok', checks: { database: 'ok' } }, 200);
    } catch {
      return json({ status: 'unavailable', checks: { database: 'unavailable' } }, 503);
    }
  });

const tokenMatches = (header: string | null, token: string) => {
  const presented = Buffer.from(header?.replace(/^Bearer\s+/i, '') ?? '');
  const expected = Buffer.from(token);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
};

/** Prometheus scrape endpoint. Only answers when enabled; requires the bearer token if set. */
export const createMetricsHandler = (
  metrics: Metrics,
  options: { enabled: boolean; token?: string }
) =>
  defineHandler(event => {
    if (event.url.pathname !== '/metrics') return undefined;
    if (!options.enabled) return undefined;
    if (options.token && !tokenMatches(event.req.headers.get('authorization'), options.token)) {
      return json({ error: 'Unauthorized' }, 401);
    }
    return new Response(metrics.render(), {
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    });
  });
