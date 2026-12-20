import { isDeepStrictEqual } from 'node:util';
import type { DatabaseAdapter } from '../../db/database';
import type { ChangeSetHandle } from '../history/historyService';
import type { RelationDb } from '../relations/db/relationsDatabase';
import { recordRelationChange } from '../relations/relationHistory';
import { validateRelationData } from '../relations/relationRules';
import { createRelationChecked, RelationRuleError } from '../relations/relationService';
import type { PublishedRelation, ReceivedRelation } from './db/workspacePublicationsDatabase';
import type { LinkFailure } from './receiveLinks';

type ChangeContext = { workspaceId: string; actor: string; changeSet: ChangeSetHandle };

export type RelationRun = {
  workspace: string;
  sourceWorkspace: string;
  /** The upstream ids of the records of the version. */
  publishedRecords: ReadonlySet<string>;
};

/** Whether the relation here has the data and order that were last received. */
const asReceived = (here: RelationDb, received: PublishedRelation) =>
  here.sort_order === received.sort_order && isDeepStrictEqual(here.data, received.data);

/**
 * Brings the relations from a record in line with what is published. Only relations made from what
 * is published are changed or removed, and only while they are as they were received: what is
 * removed here is not made again.
 */
export const receiveRelations = async (
  tx: DatabaseAdapter,
  run: RelationRun,
  entityId: string,
  wanted: readonly PublishedRelation[],
  before: readonly ReceivedRelation[] | null,
  context: () => Promise<ChangeContext>,
  /** Runs a write that leaves nothing behind if it is refused. */
  attempt: <T>(
    work: (savepoint: DatabaseAdapter, context: ChangeContext) => Promise<T>
  ) => Promise<T>
): Promise<{ relations: ReceivedRelation[] | null; failures: LinkFailure[] }> => {
  const { workspace } = run;
  const previous = before ?? [];
  const failures: LinkFailure[] = [];
  const next: ReceivedRelation[] = [];
  const wantedIds = new Set(wanted.map(relation => relation.id));

  // Removed upstream; first, so that what takes its place is allowed
  for (const received of previous) {
    if (wantedIds.has(received.id)) continue;
    // Gone only because the other record is no longer published, which keeps it
    if (!run.publishedRecords.has(received.target)) {
      next.push(received);
      continue;
    }
    const here = await tx.relations.getRelation(workspace, received.local_id);
    if (here === null || !asReceived(here, received)) continue;
    const changes = await context();
    await tx.relations.deleteRelation(workspace, here.id);
    await recordRelationChange(tx, changes, here, undefined);
  }

  const earlier = new Map(previous.map(relation => [relation.id, relation]));
  for (const relation of wanted) {
    const last = earlier.get(relation.id);
    const type = await tx.relations.getType(workspace, relation.type);
    if (last !== undefined) {
      const received = { ...relation, local_id: last.local_id };
      const here = await tx.relations.getRelation(workspace, last.local_id);
      // Removed or changed here, or as it should be
      if (here === null || !asReceived(here, last) || asReceived(here, relation) || !type) {
        next.push(received);
        continue;
      }
      const invalid = validateRelationData(type.fields, relation.data);
      if (invalid) {
        failures.push({ code: 'relation_refused', message: invalid });
        next.push(last);
        continue;
      }
      const updated = { ...here, data: relation.data, sort_order: relation.sort_order };
      const changes = await context();
      await tx.relations.updateRelation(updated);
      await recordRelationChange(tx, changes, here, updated);
      next.push(received);
      continue;
    }
    // The type was removed here, so it is not wanted here
    if (type === null) continue;
    const target = await tx.workspacePublications.getReceived(
      workspace,
      run.sourceWorkspace,
      relation.target
    );
    if (target === null) {
      failures.push({
        code: 'missing_reference',
        message: `The record ${relation.target} it is related to could not be received`
      });
      continue;
    }
    if ((await tx.entities.getEntity(workspace, target.entity_id)) === null) continue;
    const pair = (await tx.relations.listForEntity(workspace, entityId)).filter(
      one =>
        one.type_code === type.code &&
        one.source_entity_id === entityId &&
        one.target_entity_id === target.entity_id
    );
    // Related here already, which stays this workspace's own
    if (
      pair.some(one => isDeepStrictEqual(one.data, relation.data)) ||
      (type.unique_endpoint_pair && pair.length > 0)
    ) {
      continue;
    }
    try {
      const created = await attempt((savepoint, changes) =>
        createRelationChecked(savepoint, changes, type, {
          source_id: entityId,
          target_id: target.entity_id,
          data: relation.data,
          sort_order: relation.sort_order
        })
      );
      next.push({ ...relation, local_id: created.id });
    } catch (error) {
      if (!(error instanceof RelationRuleError)) throw error;
      failures.push({ code: 'relation_refused', message: error.message });
    }
  }
  return { relations: next.length === 0 ? null : next, failures };
};
