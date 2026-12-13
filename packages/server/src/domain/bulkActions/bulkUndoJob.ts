import { isRuleSource } from '@hyllahq/api-types/attributeOwnership';
import { isDeepStrictEqual } from 'node:util';
import {
  BULK_UNDO_JOB_TYPE,
  type BulkUndoPayload,
  bulkUndoPayloadSchema
} from '@hyllahq/api-types/bulkActionsContract';
import type { DatabaseAdapter } from '../../db/database';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { ChangeCursor, EntityChangeDb } from '../history/db/historyDatabase';
import {
  type ChangeSetHandle,
  openChangeSet,
  parseValueTargetKey
} from '../history/historyService';
import { restoreValue, type ValueState } from '../history/restoreService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { recordRights, runAccess } from '../transfers/transferSupport';
import { keyOf, ValueError } from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { notifyFailed, notifyFinished } from './bulkNotifications';
import { SKIP_MESSAGES } from './planRecord';
import { recordNames } from './runRecords';

/** Values put back per transaction. */
const UNDO_CHUNK_VALUES = 50;

type Checkpoint = { after: ChangeCursor | null };

type Change = EntityChangeDb & { sequence: number };

type Problem = Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>;

type Outcome = { restored: boolean; failed: boolean };

/**
 * Puts back every value a bulk action changed, as new versions. A value that no longer holds what
 * the action wrote has been changed since and is kept. The run acts with the rights of the user
 * who started it.
 */
export const createBulkUndoJob = (db: DatabaseAdapter): JobDefinition<BulkUndoPayload> => ({
  type: BULK_UNDO_JOB_TYPE,
  payloadSchema: bulkUndoPayloadSchema,
  onFailed: run => notifyFailed(db, run),
  handler: async context => {
    const { payload, runId } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const codes = new Map(
      (await db.attributes.listAttributes(workspaceId, true)).map(a => [a.id, a.code])
    );

    let after = (context.checkpoint as Checkpoint | null)?.after ?? null;
    if (context.checkpoint === null) {
      const total = (await db.jobs.getRun(payload.of))?.progress_changed ?? null;
      await context.commitChunk(async () => ({
        done: 0,
        total,
        checkpoint: { after: null } satisfies Checkpoint
      }));
    }

    for (let more = true; more; ) {
      await context.commitChunk(async tx => {
        const changes = await tx.history.listValueChangesByJob(
          workspaceId,
          payload.of,
          after,
          UNDO_CHUNK_VALUES
        );
        more = changes.length === UNDO_CHUNK_VALUES;
        const groups = await groupsByAttribute(tx, workspaceId);
        const problems: Problem[] = [];
        const changeSets = new Map<string, ChangeSetHandle>();

        const undo = async (change: Change): Promise<Outcome> => {
          const entityId = change.entity_id;
          const address = { entityId, ...parseValueTargetKey(change.target_key) };
          const field = `${codes.get(address.attributeId) ?? address.attributeId}:${
            address.locale || '*'
          }:${address.channel || '*'}`;
          const skip = (code: string, message: string, failed = false) => {
            problems.push({ entity_id: entityId, field, code, message });
            return { restored: false, failed };
          };

          if ((await tx.entities.getEntity(workspaceId, entityId)) === null) {
            return skip('missing', SKIP_MESSAGES.missing);
          }
          const candidate = await tx.values.getCandidate(keyOf(workspaceId, address));
          const current = candidate && { state: candidate.state, value: candidate.value };
          if (isDeepStrictEqual(current, change.old_value)) {
            return { restored: false, failed: false };
          }
          if (!isDeepStrictEqual(current, change.new_value)) {
            return skip('changed_since', SKIP_MESSAGES.changed_since);
          }
          const rights = await recordRights(tx, access, workspaceId, entityId, 'data.edit');
          if (!rights.value(address.locale, groups.get(address.attributeId) ?? [])) {
            return skip('forbidden', SKIP_MESSAGES.forbidden);
          }

          const before = changeSets.get(entityId);
          try {
            await tx.core.savepoint(async savepoint => {
              await restoreValue(
                savepoint,
                {
                  workspaceId,
                  actor: userId,
                  token: payload.token_id,
                  job: runId,
                  // The record's values from this chunk are one version
                  lazyChangeSet: async on => {
                    let changeSet = changeSets.get(entityId);
                    if (!changeSet) {
                      changeSet = await openChangeSet(on, {
                        workspaceId,
                        actor: userId,
                        token: payload.token_id,
                        job: runId,
                        message: `Bulk action: ${payload.label}`
                      });
                      changeSets.set(entityId, changeSet);
                    }
                    return changeSet;
                  }
                },
                address,
                change.old_value as ValueState | null
              );
            });
          } catch (error) {
            // A change set opened by what was rolled back is gone with it
            if (before === undefined) changeSets.delete(entityId);
            if (!(error instanceof ValueError || error instanceof AttributeValueError)) {
              throw error;
            }
            return skip('invalid_value', error.message, true);
          }
          return { restored: true, failed: false };
        };

        // One change set of the action is one record; count records, not values
        const records = new Map<number, Outcome>();
        for (const change of changes) {
          // What rules derived from the values of the action is derived again as they are undone
          if (isRuleSource(parseValueTargetKey(change.target_key).source)) continue;
          const outcome = await undo(change);
          const record = records.get(change.sequence);
          records.set(change.sequence, {
            restored: outcome.restored || (record?.restored ?? false),
            failed: outcome.failed || (record?.failed ?? false)
          });
        }
        // A record whose values were split over two chunks was counted with the first
        if (after !== null) records.delete(after.sequence);
        const last = changes.at(-1);
        if (last) after = { sequence: last.sequence, ordinal: last.ordinal };

        const nameOf = await recordNames(
          tx,
          access,
          workspaceId,
          problems.map(problem => problem.entity_id!)
        );
        const outcomes = [...records.values()];
        return {
          done: outcomes.length,
          changed: outcomes.filter(outcome => outcome.restored).length,
          failed: outcomes.filter(outcome => outcome.failed).length,
          unchanged: outcomes.filter(outcome => !outcome.restored && !outcome.failed).length,
          errors: problems.map(problem => ({
            ...problem,
            record_ref: nameOf(problem.entity_id!),
            record_key: null
          })),
          checkpoint: { after } satisfies Checkpoint
        };
      });
    }

    await context.commitChunk(async tx => {
      await notifyFinished(tx, runId);
      return { done: 0, checkpoint: { after } satisfies Checkpoint };
    });
    return null;
  }
});
