import { RULES_APPLY_JOB_TYPE, ruleCodeSchema } from '@hyllahq/api-types/rulesContract';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import { openChangeSet } from '../history/historyService';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { applyRule } from '../values/valueService';
import { ruleSource } from './ruleUnits';

const CHUNK = 50;

export const applyRulePayloadSchema = z.object({ code: ruleCodeSchema });
type Payload = z.infer<typeof applyRulePayloadSchema>;

type Position = { depth: number; id: string };

const compare = (a: Position, b: Position) => a.depth - b.depth || (a.id < b.id ? -1 : 1);

/**
 * The records the rule may write or has written, each after its parents, so that a variant sees
 * what it now inherits.
 */
const recordsOfRule = async (db: DatabaseAdapter, workspaceId: string, code: string) => {
  const rule = (await db.rules.listRules(workspaceId)).find(candidate => candidate.code === code);
  const holders = new Set(await db.values.listEntityIdsBySource(workspaceId, ruleSource(code)));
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

/** Brings every record in line with a rule after it was created, changed, disabled or deleted. */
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
        for (const { id } of chunk) {
          const write = { workspaceId, job: runId, lazyChangeSet };
          if (await applyRule(tx, write, id, code)) changed++;
        }
        return {
          done: chunk.length,
          changed,
          unchanged: chunk.length - changed,
          checkpoint: chunk.at(-1)!
        };
      });
    }
    return null;
  }
});
