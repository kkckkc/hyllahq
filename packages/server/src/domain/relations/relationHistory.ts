import type { DatabaseAdapter } from '../../db/database';
import { recordChanges, type ChangeSetHandle, type HistoryInput } from '../history/historyService';
import type { RelationDb } from './db/relationsDatabase';

/** A relation as a version holds it. */
export const relationState = (relation: RelationDb | undefined) =>
  relation && {
    type_code: relation.type_code,
    source_entity_id: relation.source_entity_id,
    target_entity_id: relation.target_entity_id,
    data: relation.data,
    sort_order: relation.sort_order
  };

/** A relation is part of the history of both of its records. */
export const recordRelationChange = async (
  tx: DatabaseAdapter,
  context: { workspaceId: string; actor: string; changeSet?: ChangeSetHandle },
  before: RelationDb | undefined,
  after: RelationDb | undefined
) => {
  const relation = (after ?? before)!;
  const inputs: HistoryInput[] = [relation.source_entity_id, relation.target_entity_id].map(
    entityId => ({
      entityId,
      kind: 'relation',
      targetKey: relation.id,
      old: relationState(before) ?? null,
      new: relationState(after) ?? null
    })
  );
  await recordChanges(tx, context, inputs);
};
