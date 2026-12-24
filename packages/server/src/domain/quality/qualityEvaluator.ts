import type { DatabaseAdapter } from '../../db/database';
import type { SpellChecker } from '../../spellcheck/spellChecker';
import {
  type ExternalConnectorEnv,
  isExternalConnector,
  loadExternalSpellChecker
} from '../externalConnectors/externalConnector';
import { createLogger } from '../../utils/logger';
import { createStaleEvaluator } from '../../utils/staleEvaluator';
import { evaluateEntity, loadQualityContext } from './qualityService';

const logger = createLogger('quality');

export type QualityEvaluatorOptions = {
  db: DatabaseAdapter;
  /** Used by workspaces that have not chosen one */
  checker: SpellChecker;
  /** Runs the checkers of bundles; they cannot be chosen without it */
  external?: ExternalConnectorEnv;
  pollIntervalMs: number;
  now?: () => Date;
};

/**
 * Scores the entities marked as stale. It runs apart from the writes that mark them, because the
 * spell checker can be slow or down.
 */
export const createQualityEvaluator = (options: QualityEvaluatorOptions) => {
  const { db, checker: defaultChecker, external } = options;
  /** The checker the workspace chose, or the server's. */
  const checkerOf = async (workspaceId: string): Promise<SpellChecker> => {
    const chosen = await db.quality.getSpellChecker(workspaceId);
    if (chosen === null) return defaultChecker;
    if (!isExternalConnector(chosen) || !external) {
      throw new Error(`The spell checker '${chosen}' cannot be used`);
    }
    return loadExternalSpellChecker(db, external, workspaceId, chosen);
  };

  return createStaleEvaluator({
    db,
    logger,
    pollIntervalMs: options.pollIntervalMs,
    now: options.now,
    queueOf: adapter => adapter.quality,
    loadContext: workspaceId => loadQualityContext(db, workspaceId),
    evaluate: async (stale, context, { signal, retry }) => {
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
        signal
      );
      const saved = await db.core.transaction(async tx => {
        // Cleared, marked again or claimed by another while this ran, which makes the scores
        // outdated: whoever holds the mark now scores the entity, if it still has criteria
        if (!(await tx.quality.holdsStale(stale))) return false;
        await tx.quality.replaceScores(workspaceId, entityId, rows);
        // What could be judged is saved; the rest is tried again later
        if (!unavailable) await tx.quality.clearStale(stale);
        return true;
      });
      if (saved && unavailable) {
        logger.warn(`The spell checker failed for entity ${entityId}: ${unavailable.message}`);
        await retry();
      }
    }
  });
};
