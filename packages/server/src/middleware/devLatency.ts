import { defineHandler } from 'h3';
import type { ServerConfig } from '../config';
import { createLogger } from '../utils/logger';

const logger = createLogger('dev-latency');

export const createDevLatencyMiddleware = ({
  apiDelayMs,
  apiDelayVarianceMs
}: Pick<ServerConfig['dev'], 'apiDelayMs' | 'apiDelayVarianceMs'>) => {
  if (apiDelayMs === 0) return defineHandler(() => undefined);

  logger.info(`Simulating API latency: ${apiDelayMs}ms ±${apiDelayVarianceMs}ms`);

  return defineHandler(async () => {
    const delay = Math.max(0, apiDelayMs + (Math.random() * 2 - 1) * apiDelayVarianceMs);
    await new Promise(resolve => setTimeout(resolve, delay));
  });
};
