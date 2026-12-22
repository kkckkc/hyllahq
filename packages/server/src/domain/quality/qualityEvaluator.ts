import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { SpellChecker } from '../../spellcheck/spellChecker';
import {
  type ExternalConnectorEnv,
  isExternalConnector,
  loadExternalSpellChecker
} from '../externalConnectors/externalConnector';
import { createLogger } from '../../utils/logger';
import type { StaleEntity } from './db/qualityDatabase';
import { evaluateEntity, loadQualityContext, type QualityContext } from './qualityService';

const logger = createLogger('quality');

const BATCH = 20;
/** Longer than a batch takes, so that another job server does not score the same entities. */
const LEASE_MS = 10 * 60_000;
const RETRY_BASE_MS = 30_000;
const MAX_RETRY_MS = 60 * 60_000;

export type QualityEvaluatorOptions = {
  db: DatabaseAdapter;
  /** Used by workspaces that have not chosen one */
  checker: SpellChecker;
  /** Runs the checkers of bundles; they cannot be chosen without it */
  external?: ExternalConnectorEnv;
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

/**
 * Scores the entities marked as stale. It runs apart from the writes that mark them, because the
 * spell checker can be slow or down.
 */
export const createQualityEvaluator = (options: QualityEvaluatorOptions) => {
  const { db, checker: defaultChecker, external } = options;
  const now = options.now ?? (() => new Date());
  const shutdown = new AbortController();
  let loop: Promise<void> | null = null;

  const retry = (stale: StaleEntity) =>
    db.quality.retryStale(
      { ...stale, attempts: stale.attempts + 1 },
      new Date(now().getTime() + Math.min(RETRY_BASE_MS * 2 ** stale.attempts, MAX_RETRY_MS))
    );

  /** The checker the workspace chose, or the server's. */
  const checkerOf = async (workspaceId: string): Promise<SpellChecker> => {
    const chosen = await db.quality.getSpellChecker(workspaceId);
    if (chosen === null) return defaultChecker;
    if (!isExternalConnector(chosen) || !external) {
      throw new Error(`The spell checker '${chosen}' cannot be used`);
    }
    return loadExternalSpellChecker(db, external, workspaceId, chosen);
  };

  const evaluate = async (stale: StaleEntity, context: QualityContext) => {
    const { workspace_id: workspaceId, entity_id: entityId } = stale;
    const entity = await db.entities.getEntity(workspaceId, entityId);
    // Deleted since it was marked, which removed the mark too
    if (!entity) return;
    const { rows, unavailable } = await evaluateEntity(
      db,
      await checkerOf(workspaceId),
      workspaceId,
      entity,
      context,
      shutdown.signal
    );
    const saved = await db.core.transaction(async tx => {
      // Cleared, marked again or claimed by another while this ran, which makes the scores outdated:
      // whoever holds the mark now scores the entity, if it still has criteria
      if (!(await tx.quality.holdsStale(stale))) return false;
      await tx.quality.replaceScores(workspaceId, entityId, rows);
      // What could be judged is saved; the rest is tried again later
      if (!unavailable) await tx.quality.clearStale(stale);
      return true;
    });
    if (saved && unavailable) {
      logger.warn(`The spell checker failed for entity ${entityId}: ${unavailable.message}`);
      await retry(stale);
    }
  };

  /** One pass over the due entities; how many were taken. */
  const tick = async () => {
    const started = now();
    const due = await db.core.transaction(tx =>
      tx.quality.claimStale(started, new Date(started.getTime() + LEASE_MS), BATCH, randomUUID())
    );
    const contexts = new Map<string, QualityContext>();
    for (const stale of due) {
      if (shutdown.signal.aborted) break;
      try {
        let context = contexts.get(stale.workspace_id);
        if (!context) {
          context = await loadQualityContext(db, stale.workspace_id);
          contexts.set(stale.workspace_id, context);
        }
        await evaluate(stale, context);
      } catch (error) {
        logger.error(`Entity ${stale.entity_id} could not be scored`, error);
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
        logger.error('Scoring pass failed', error);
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
