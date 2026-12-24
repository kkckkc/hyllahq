import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { DatabaseAdapter } from '../db/database';
import type { createLogger } from './logger';

const BATCH = 20;
/** Longer than a batch takes, so that another job server does not evaluate the same entities. */
const LEASE_MS = 10 * 60_000;
const RETRY_BASE_MS = 30_000;
const MAX_RETRY_MS = 60 * 60_000;

/** An entity that waits to be evaluated again, as taken by a claim. */
export type StaleEntity = {
  workspace_id: string;
  entity_id: string;
  token: string;
  /** Which claim took the mark, so that one whose lease ran out can tell it was overtaken */
  claim: string;
  attempts: number;
};

/** The marks of the entities that wait. */
type StaleQueue = {
  claimStale(now: Date, leaseUntil: Date, limit: number, claim: string): Promise<StaleEntity[]>;
  retryStale(stale: StaleEntity, at: Date): Promise<void>;
};

export type StaleEvaluatorOptions<Context> = {
  db: DatabaseAdapter;
  logger: ReturnType<typeof createLogger>;
  queueOf: (db: DatabaseAdapter) => StaleQueue;
  /** What the entities of a workspace are evaluated with, loaded once for a batch. */
  loadContext: (workspaceId: string) => Promise<Context>;
  /** Evaluates one entity, saves the result and clears its mark; `retry` keeps it for later. */
  evaluate: (
    stale: StaleEntity,
    context: Context,
    tools: { signal: AbortSignal; retry: () => Promise<void> }
  ) => Promise<void>;
  pollIntervalMs: number;
  now?: () => Date;
};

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

/** Evaluates the entities marked as stale, apart from the writes that mark them. */
export const createStaleEvaluator = <Context>(options: StaleEvaluatorOptions<Context>) => {
  const { db, logger, queueOf } = options;
  const now = options.now ?? (() => new Date());
  const shutdown = new AbortController();
  let loop: Promise<void> | null = null;

  const retry = (stale: StaleEntity) =>
    queueOf(db).retryStale(
      { ...stale, attempts: stale.attempts + 1 },
      new Date(now().getTime() + Math.min(RETRY_BASE_MS * 2 ** stale.attempts, MAX_RETRY_MS))
    );

  /** One pass over the due entities; how many were taken. */
  const tick = async () => {
    const started = now();
    const due = await db.core.transaction(tx =>
      queueOf(tx).claimStale(started, new Date(started.getTime() + LEASE_MS), BATCH, randomUUID())
    );
    const contexts = new Map<string, Context>();
    for (const stale of due) {
      if (shutdown.signal.aborted) break;
      // Lets the heartbeats of the jobs through, as reads of SQLite do not wait for anything
      await setImmediate();
      try {
        let context = contexts.get(stale.workspace_id);
        if (context === undefined) {
          context = await options.loadContext(stale.workspace_id);
          contexts.set(stale.workspace_id, context);
        }
        await options.evaluate(stale, context, {
          signal: shutdown.signal,
          retry: () => retry(stale)
        });
      } catch (error) {
        logger.error(`Entity ${stale.entity_id} could not be evaluated`, error);
        await retry(stale);
      }
    }
    return due.length;
  };

  const run = async () => {
    while (!shutdown.signal.aborted) {
      let handled = 0;
      try {
        handled = await tick();
      } catch (error) {
        logger.error('Evaluation pass failed', error);
      }
      // A full batch suggests more is due, so go on at once
      if (handled < BATCH) await delay(options.pollIntervalMs, shutdown.signal);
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
