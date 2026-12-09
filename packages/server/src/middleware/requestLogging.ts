import { randomUUID } from 'node:crypto';
import { defineMiddleware } from 'h3';
import { createLogger } from '../utils/logger';
import { type Metrics, routeLabel } from '../utils/metrics';
import { runWithRequestContext } from '../utils/requestContext';

const logger = createLogger('http');

export const REQUEST_ID_HEADER = 'x-request-id';

// Operational endpoints are polled frequently; logging each probe only adds noise
const quietPaths = new Set(['/healthz', '/readyz', '/metrics', '/api/health']);

const validRequestId = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Assigns every request an id (reusing a well-formed `x-request-id` from a proxy), exposes it as
 * a response header and to the logger, then writes one access log line and records metrics.
 */
export const createRequestLoggingMiddleware = (metrics: Metrics) =>
  defineMiddleware(async (event, next) => {
    const incoming = event.req.headers.get(REQUEST_ID_HEADER);
    const requestId = incoming && validRequestId.test(incoming) ? incoming : randomUUID();
    event.res.headers.set(REQUEST_ID_HEADER, requestId);

    const started = performance.now();
    const pathname = event.url.pathname;
    const method = event.req.method;

    return runWithRequestContext({ requestId }, async () => {
      let status = 500;
      try {
        const body = await next();
        status = event.res.status ?? (body instanceof Response ? body.status : 200);
        if (body instanceof Response) status = body.status;
        return body;
      } catch (error) {
        const errorStatus = (error as { status?: number }).status;
        status = typeof errorStatus === 'number' ? errorStatus : 500;
        throw error;
      } finally {
        const durationMs = performance.now() - started;
        metrics.observeRequest(
          { method, route: routeLabel(pathname), status: String(status) },
          durationMs / 1000
        );
        if (!quietPaths.has(pathname)) {
          logger.info('Request completed', {
            method,
            path: pathname,
            status,
            durationMs: Math.round(durationMs * 10) / 10
          });
        }
      }
    });
  });
