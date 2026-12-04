import { OpenAPIHandler } from '@orpc/openapi/fetch';
import { type Context, ORPCError, onError, type Router } from '@orpc/server';
import { defineHandler, type H3Event } from 'h3';
import { createLogger } from './logger';

const logger = createLogger('orpc');

export const API_PREFIX = '/api';

/**
 * H3 adapter for an oRPC router. Requests that don't match a route are left for the next
 * handler in the chain.
 */
export const createOrpcHandler = <TContext extends Context>(
  // biome-ignore lint/suspicious/noExplicitAny: the router's contract is irrelevant here
  router: Router<any, TContext>,
  context: (event: H3Event) => TContext
) => {
  const handler = new OpenAPIHandler<Context>(router, {
    clientInterceptors: [
      onError(error => {
        // Expected client errors are not worth logging
        if (!(error instanceof ORPCError) || error.status >= 500) {
          logger.error('Request failed', error);
        }
      })
    ]
  });

  return defineHandler(async event => {
    const result = await handler.handle(event.req, {
      prefix: API_PREFIX,
      context: context(event)
    });
    return result.matched ? result.response : undefined;
  });
};
