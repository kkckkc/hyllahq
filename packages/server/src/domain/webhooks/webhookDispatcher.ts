import { randomUUID } from 'node:crypto';
import type { WebhookConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { deliverNext } from './webhookDelivery';

const logger = createLogger('webhooks');

/** How many webhooks one pass takes on at most. */
const BATCH = 20;

export type WebhookDispatcherOptions = {
  db: DatabaseAdapter;
  config: WebhookConfig;
  now?: () => Date;
  random?: () => number;
};

/** Resolves after the delay, or as soon as the signal aborts. */
const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });

/**
 * Delivers the change feed to webhooks. Each pass leases the webhooks that are due, so several job
 * servers can share the work, and takes one step for each: a webhook gets its events in order, one
 * delivery at a time, and its position moves only when the receiver has them. A webhook with more
 * to deliver is due again at once; a failing one waits for its retry.
 */
export const createWebhookDispatcher = (options: WebhookDispatcherOptions) => {
  const { db, config } = options;
  const now = options.now ?? (() => new Date());
  // Long enough for a delivery to time out, so a lease is not taken over while it is in flight
  const leaseMs = config.timeoutMs * 2 + 30_000;
  const shutdown = new AbortController();
  let loop: Promise<void> | null = null;

  /** One pass over the due webhooks; how many were handled. */
  const tick = async () => {
    const leaseToken = randomUUID();
    const started = now();
    const due = await db.webhooks.claimDue({
      leaseToken,
      now: started,
      leaseExpiresAt: new Date(started.getTime() + leaseMs),
      limit: BATCH
    });
    await Promise.all(
      due.map(async webhook => {
        try {
          const outcome = await deliverNext(db, webhook, {
            ...config,
            now,
            ...(options.random ? { random: options.random } : {})
          });
          // A webhook changed or deleted meanwhile keeps the change; it is due again anyway
          await db.webhooks.settle(webhook.id, leaseToken, outcome);
        } catch (error) {
          logger.error(`Webhook ${webhook.id} could not be handled`, error);
        }
      })
    );
    return due.length;
  };

  const run = async () => {
    while (!shutdown.signal.aborted) {
      let handled = 0;
      try {
        handled = await tick();
      } catch (error) {
        logger.error('Webhook pass failed', error);
      }
      // A full batch suggests more is due, so go on at once
      if (handled < BATCH) await delay(config.pollIntervalMs, shutdown.signal);
    }
  };

  return {
    tick,
    start: () => {
      loop ??= run();
      return loop;
    },
    stop: async () => {
      shutdown.abort();
      await loop;
    }
  };
};
