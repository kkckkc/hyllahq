import {
  BULK_ACTION_MAX_RECORDS,
  type BulkSelection
} from '@hyllahq/api-types/bulkActionsContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { asksUnreadableLocale, reachedSearch } from '../entities/searchReach';
import { visibleTo } from '../workspace/recordAccess';

/** The records that were asked for cannot be used, and why, for a job that has to tell. */
export class SelectionError extends ORPCError<'BAD_REQUEST', undefined> {
  constructor(
    readonly reason: 'no_matches' | 'too_many_matches' | 'view_unavailable' | 'broken_criteria',
    message: string
  ) {
    super('BAD_REQUEST', { message });
  }
}

/** The selected records the user can see, leaving out those already below another one. */
const namedRecords = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  entityTypeId: string,
  ids: readonly string[]
) => {
  const found = (await db.entities.getEntities(workspace, [...new Set(ids)])).filter(
    entity => entity.entity_type_id === entityTypeId
  );
  const visible = await visibleTo(db, access, found);
  const selected = new Set(visible.map(entity => entity.id));
  const parents = new Map<string, EntityDb | null>(found.map(entity => [entity.id, entity]));
  const isBelowSelected = async (entity: EntityDb) => {
    let parentId = entity.parent_id;
    while (parentId !== null) {
      if (selected.has(parentId)) return true;
      if (!parents.has(parentId)) {
        parents.set(parentId, await db.entities.getEntity(workspace, parentId));
      }
      parentId = parents.get(parentId)?.parent_id ?? null;
    }
    return false;
  };
  const result: string[] = [];
  for (const entity of visible) {
    if (!(await isBelowSelected(entity))) result.push(entity.id);
  }
  return result.toSorted();
};

/** The ids an action runs on, in id order; what is below them is selected with them. */
export const resolveSelection = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  { entity_type_id, ids, record_filter }: BulkSelection
) => {
  if ((await db.entities.getEntityType(workspace, entity_type_id)) === null) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity type not found' });
  }
  let selected: string[];
  if (ids !== undefined) {
    selected = await namedRecords(db, access, workspace, entity_type_id, ids);
  } else {
    const search = { record_filter, entity_type_id };
    if (asksUnreadableLocale(access, search)) {
      throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
    }
    selected = await db.entities.searchEntityIds(
      workspace,
      await reachedSearch(db, access, workspace, search)
    );
  }
  if (selected.length === 0) {
    throw new SelectionError('no_matches', 'No records are selected');
  }
  if (selected.length > BULK_ACTION_MAX_RECORDS) {
    throw new SelectionError(
      'too_many_matches',
      `At most ${BULK_ACTION_MAX_RECORDS} records can be selected; narrow the selection`
    );
  }
  return selected;
};
