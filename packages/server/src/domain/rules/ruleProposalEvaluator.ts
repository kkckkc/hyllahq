import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { createStaleEvaluator } from '../../utils/staleEvaluator';
import { notifyRuleProposed, syncRuleProposals } from '../changeRequests/ruleProposals';
import type { RuleDb } from './db/rulesDatabase';
import { type RehearsedValue, rehearseRule } from './rehearseRule';

const logger = createLogger('rule-proposals');

export type RuleProposalEvaluatorOptions = {
  db: DatabaseAdapter;
  pollIntervalMs: number;
  now?: () => Date;
};

const isSame = (rule: RuleDb, other: RuleDb | undefined) =>
  other?.status === 'active' && other.updated_at.getTime() === rule.updated_at.getTime();

/**
 * Works out what rules propose for the records marked as stale. It runs apart from the writes that
 * mark them, so that a save of several values gives one proposal of what they are together.
 */
export const createRuleProposalEvaluator = ({
  db,
  pollIntervalMs,
  now
}: RuleProposalEvaluatorOptions) =>
  createStaleEvaluator({
    db,
    logger,
    pollIntervalMs,
    now,
    queueOf: adapter => adapter.rules,
    // The rules are read for each record, as one may be paused meanwhile
    loadContext: async () => null,
    evaluate: async stale => {
      const { workspace_id: workspaceId, entity_id: entityId } = stale;
      const entity = await db.entities.getEntity(workspaceId, entityId);
      // Deleted since it was marked, which removed the mark too
      if (!entity) return;
      const rules = (await db.rules.listRules(workspaceId)).filter(
        ({ status, definition, entity_type_id }) =>
          status === 'active' &&
          definition.output === 'propose' &&
          // The others propose when they run
          definition.runs === 'on_change' &&
          entity_type_id === entity.entity_type_id
      );
      // Before the mark is held, so that no one who writes to the record waits for it
      const rehearsed: { rule: RuleDb; values: RehearsedValue[] }[] = [];
      for (const rule of rules) {
        const { values } = await rehearseRule(db, rule, entityId);
        rehearsed.push({ rule, values });
      }
      await db.core.transaction(async tx => {
        // Marked again or claimed by another while this ran: whoever holds the mark now goes on
        if (!(await tx.rules.holdsStale(stale))) return;
        const current = new Map((await tx.rules.listRules(workspaceId)).map(r => [r.code, r]));
        for (const { rule, values } of rehearsed) {
          // The job of a rule that was changed brings its records in line
          if (!isSame(rule, current.get(rule.code))) continue;
          const request = await syncRuleProposals(tx, rule, entityId, values);
          if (request) await notifyRuleProposed(tx, rule, [request]);
        }
        await tx.rules.clearStale(stale);
      });
    }
  });
