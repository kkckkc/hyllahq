import { RULES_APPLY_JOB_TYPE } from '@hyllahq/api-types/rulesContract';
import type { DatabaseAdapter } from '../../db/database';
import { enqueueJob, type EnqueueOptions } from '../jobs/enqueueJob';
import { applyRulePayloadSchema, type NightlyRun } from './applyRulePayload';
import type { RuleDb } from './db/rulesDatabase';
import { ruleProblems, wholeProblem } from './ruleValidation';

export const APPLY_RULE = { type: RULES_APPLY_JOB_TYPE, payloadSchema: applyRulePayloadSchema };

/** Queues a run of an active rule over all its records, and makes it the last run of the rule. */
export const queueRuleRun = (
  db: DatabaseAdapter,
  { workspace_id: workspaceId, code }: Pick<RuleDb, 'workspace_id' | 'code'>,
  options: Pick<EnqueueOptions, 'createdBy' | 'dedupeKey'>,
  nightly?: NightlyRun
) =>
  db.core.transaction(async tx => {
    const run = await enqueueJob(
      tx,
      APPLY_RULE,
      { code, remove: false, ...(nightly && { nightly }) },
      { workspaceId, ...options }
    );
    // With a dedupe key it can be one that was queued before and has got further
    if (run.status === 'queued') {
      await tx.rules.startRun(workspaceId, code, run.id, run.created_at);
    }
  });

/**
 * Queues the first of the rules that is still to run at night. Its run queues the next once it has
 * ended, so that a rule that reads what another writes comes after it.
 */
export const queueNightlyRun = async (
  db: DatabaseAdapter,
  workspaceId: string,
  { id, next }: NightlyRun
) => {
  const rules = new Map((await db.rules.listRules(workspaceId)).map(rule => [rule.code, rule]));
  for (const [index, code] of next.entries()) {
    const rule = rules.get(code);
    if (rule?.status !== 'active' || rule.definition.runs !== 'nightly') continue;
    // A run of a rule that cannot be applied would only take back its values
    if (wholeProblem(await ruleProblems(db, rule)) !== null) continue;
    await queueRuleRun(
      db,
      rule,
      // A run that is retried after it queued the next does not queue it twice
      { dedupeKey: `${id}:${code}` },
      { id, next: next.slice(index + 1) }
    );
    return true;
  }
  return false;
};
