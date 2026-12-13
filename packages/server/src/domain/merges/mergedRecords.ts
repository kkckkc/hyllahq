import { ORPCError } from '@orpc/server';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { rightOnRecord } from '../workspace/recordAccess';

/**
 * The merge that took a record away, for a caller who may see its survivor; null for an id that
 * was never merged, and for a survivor out of the caller's reach, so that ids cannot be probed.
 */
export const visibleMerge = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
) => {
  const merge = await db.merges.getMerge(workspace, id);
  if (merge === null) return null;
  const right = await rightOnRecord(db, access, workspace, merge.into_id, 'data.view');
  return right === 'allowed' ? merge : null;
};

/** For a write to a record that is not there: says where it went, if it was merged away. */
export const requireUnmerged = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
) => {
  if ((await db.entities.getEntity(workspace, id)) !== null) return;
  const merge = await visibleMerge(db, access, workspace, id);
  if (merge === null) return;
  throw new ORPCError('CONFLICT', {
    message: `The record was merged into ${merge.into_id}`,
    data: { merged_into: merge.into_id }
  });
};

/** A record a write names: merged away, it is refused with its survivor; gone, not found. */
export const requireWritableEntity = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  id: string
): Promise<EntityDb> => {
  await requireUnmerged(db, access, workspace, id);
  const entity = await db.entities.getEntity(workspace, id);
  if (entity === null) throw new ORPCError('NOT_FOUND', { message: 'Entity not found' });
  return entity;
};
