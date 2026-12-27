import { RULES_APPLY_JOB_TYPE } from '@hyllahq/api-types/rulesContract';
import type { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { recordNames } from '../bulkActions/runRecords';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { ChangeSetHandle } from '../history/historyService';
import { openChangeSet } from '../history/historyService';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { applyRule } from '../values/valueService';
import { toAccess } from '../workspace/access';
import {
  notifyRuleProposed,
  syncRuleProposals,
  withdrawRuleProposals
} from '../changeRequests/ruleProposals';
import { applyRulePayloadSchema } from './applyRulePayload';
import { rehearseRule } from './rehearseRule';
import type { RuleUnitProblem } from './runRules';
import { ruleSource } from './ruleUnits';

const CHUNK = 50;

type Payload = z.infer<typeof applyRulePayloadSchema>;

type Position = { depth: number; id: string };

const compare = (a: Position, b: Position) => a.depth - b.depth || (a.id < b.id ? -1 : 1);

/** The requests of the rule that wait for approval. */
const pendingOfRule = (db: DatabaseAdapter, workspaceId: string, code: string) =>
  db.changeRequests.listRequests(workspaceId, { viewer: '', status: 'pending', rule_code: code });

/**
 * The records the rule may write or has written or proposed values for, each after its parents, so that a variant sees
 * what it now inherits.
 */
const recordsOfRule = async (db: DatabaseAdapter, workspaceId: string, code: string) => {
  const rule = (await db.rules.listRules(workspaceId)).find(candidate => candidate.code === code);
  const holders = new Set(await db.values.listEntityIdsBySource(workspaceId, ruleSource(code)));
  for (const { entity_id } of await pendingOfRule(db, workspaceId, code)) holders.add(entity_id);
  const entities = await db.entities.listEntities(workspaceId, {});
  const parents = new Map(entities.map(entity => [entity.id, entity.parent_id]));
  const depthOf = (id: string) => {
    let depth = 0;
    // The bound only matters for a tree with a cycle, which writing a value refuses
    for (let at = parents.get(id); at && depth <= parents.size; at = parents.get(at)) depth++;
    return depth;
  };
  return entities
    .filter(entity => entity.entity_type_id === rule?.entity_type_id || holders.has(entity.id))
    .map(entity => ({ id: entity.id, depth: depthOf(entity.id) }))
    .toSorted(compare);
};

/** The rule, if it is on and proposes its values. */
const proposingRule = async (db: DatabaseAdapter, workspaceId: string, code: string) =>
  (await db.rules.listRules(workspaceId)).find(
    rule => rule.code === code && rule.enabled && rule.definition.output === 'propose'
  );

/** What to call records in the errors of a run: titles the user who started it may read. */
const namesFor = async (
  db: DatabaseAdapter,
  workspaceId: string,
  userId: string | null,
  ids: readonly string[]
): Promise<(id: string) => string> => {
  const user = userId === null ? null : await db.auth.getUser(userId);
  if (!user?.is_active || ids.length === 0) return id => id;
  const grants = await db.workspaces.listUserGrants(user.id, workspaceId);
  return recordNames(db, toAccess(user, grants), workspaceId, ids);
};

const fieldOf = ({ target }: RuleUnitProblem) =>
  `${target.attributeId}:${target.locale}:${target.channel}`;

/**
 * Brings every record in line with a rule after it was created, changed, disabled or deleted. What a
 * rule that proposes would change is proposed; once it is disabled or deleted its values are
 * removed as those of any other rule.
 * Where the rule cannot work out a value for a record, such as for a missing input, the run lists
 * the record with the reason.
 */
export const createApplyRuleJob = (db: DatabaseAdapter): JobDefinition<Payload> => ({
  type: RULES_APPLY_JOB_TYPE,
  payloadSchema: applyRulePayloadSchema,
  handler: async context => {
    const { workspaceId, createdBy, runId, signal } = context;
    const { code } = context.payload;
    if (workspaceId === null) throw new PermanentJobError('The run has no workspace');
    const records = await recordsOfRule(db, workspaceId, code);
    const after = context.checkpoint as Position | null;
    const left = after ? records.filter(record => compare(record, after) > 0) : records;

    await context.commitChunk(async () => ({
      done: 0,
      total: records.length,
      checkpoint: after
    }));
    for (let index = 0; index < left.length; index += CHUNK) {
      signal.throwIfAborted();
      const chunk = left.slice(index, index + CHUNK);
      await context.commitChunk(async tx => {
        let changeSet: ChangeSetHandle | undefined;
        const lazyChangeSet = async (on: DatabaseAdapter) => {
          changeSet ??= await openChangeSet(on, {
            workspaceId,
            actor: createdBy,
            job: runId,
            source: ruleSource(code)
          });
          return changeSet;
        };
        let changed = 0;
        let proposed = 0;
        const rule = await proposingRule(tx, workspaceId, code);
        const problems: { entityId: string; problem: RuleUnitProblem }[] = [];
        for (const { id } of chunk) {
          const write = { workspaceId, job: runId, lazyChangeSet };
          let outcome: { written: boolean; problems: RuleUnitProblem[] };
          if (rule) {
            const { values, problems } = await rehearseRule(tx, rule, id);
            const request = await syncRuleProposals(tx, rule, id, values);
            if (request) proposed++;
            outcome = { written: false, problems };
          } else {
            outcome = await applyRule(tx, write, id, code);
            if (await withdrawRuleProposals(tx, workspaceId, code, id)) outcome.written = true;
          }
          // A record the rule has a problem with counts as failed, whatever else it wrote
          if (outcome.problems.length > 0) {
            problems.push(...outcome.problems.map(problem => ({ entityId: id, problem })));
          } else if (outcome.written) {
            changed++;
          }
        }
        const failing = new Set(problems.map(({ entityId }) => entityId));
        const nameOf = await namesFor(tx, workspaceId, createdBy, [...failing]);
        const errors: JobRecordErrorInput[] = problems.map(({ entityId, problem }) => ({
          record_ref: nameOf(entityId),
          record_key: null,
          entity_id: entityId,
          field: fieldOf(problem),
          code: problem.code,
          message: problem.message
        }));
        return {
          done: chunk.length,
          changed,
          proposed,
          failed: failing.size,
          unchanged: Math.max(0, chunk.length - changed - proposed - failing.size),
          errors,
          checkpoint: chunk.at(-1)!
        };
      });
    }
    const rule = await proposingRule(db, workspaceId, code);
    if (rule) {
      await notifyRuleProposed(db, rule, await pendingOfRule(db, workspaceId, code));
    }
    return null;
  }
});
