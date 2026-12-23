import type { DatabaseAdapter } from '../../db/database';
import type { EntityDb, EntityFilter } from '../entities/db/entitiesDatabase';
import type { ArchiveDb, ListingDb } from './db/listingsDatabase';

/** The delivery targets of the workspace, with their channel. */
export const listWorkspaceTargets = async (db: DatabaseAdapter, workspace: string) => {
  const channels = await db.locales.listChannels(workspace);
  const targets = await Promise.all(
    channels.map(async channel =>
      (await db.deliveries.listTargets(workspace, channel.code)).map(target => ({
        ...target,
        channel_label: channel.label
      }))
    )
  );
  return targets.flat();
};

const addMonths = (date: Date, months: number) => {
  const result = new Date(date);
  result.setUTCMonth(result.getUTCMonth() + months);
  return result;
};

export type Deletion = {
  archive: ArchiveDb | null;
  released: boolean;
  /** Ids of the targets that still hold the record. */
  pending: string[];
  delisted: number;
  canDelete: boolean;
  deletableFrom: Date | null;
};

/**
 * Whether records may be deleted: those no channel ever received, and those that have been
 * archived for as long as the workspace asks and that no target holds any longer.
 */
export const loadDeletions = async (
  db: DatabaseAdapter,
  workspace: string,
  entities: readonly EntityDb[],
  now = new Date()
) => {
  const ids = entities.map(entity => entity.id);
  const listings = await db.listings.listingsOf(workspace, ids);
  const possibly = new Set(await db.listings.possiblyReleased(workspace, ids));
  const targets = new Set((await listWorkspaceTargets(db, workspace)).map(target => target.id));
  const months = await db.listings.getDeleteAfterMonths(workspace);

  // A variant is archived with the nearest record above it that is
  const archivedAbove = new Map<string, string>();
  for (const entity of entities) {
    let current: EntityDb | null = entity;
    while (current && current.status !== 'archived') {
      current = current.parent_id
        ? await db.entities.getEntity(workspace, current.parent_id)
        : null;
    }
    if (current) archivedAbove.set(entity.id, current.id);
  }
  const archives = new Map(
    (await db.listings.getArchives(workspace, [...new Set(archivedAbove.values())])).map(item => [
      item.entity_id,
      item
    ])
  );

  const byEntity = new Map<string, ListingDb[]>();
  for (const listing of listings) {
    for (const id of new Set([listing.entity_id, listing.root_id])) {
      byEntity.set(id, [...(byEntity.get(id) ?? []), listing]);
    }
  }

  return new Map<string, Deletion>(
    entities.map(entity => {
      const own = byEntity.get(entity.id) ?? [];
      const released = own.length > 0 || possibly.has(entity.id);
      const pending = [
        ...new Set(
          own
            .filter(item => item.delisted_at === null && targets.has(item.target_id))
            .map(item => item.target_id)
        )
      ];
      const archive = archives.get(archivedAbove.get(entity.id) ?? '') ?? null;
      const deletableFrom = released && archive ? addMonths(archive.archived_at, months) : null;
      return [
        entity.id,
        {
          archive,
          released,
          pending,
          delisted: new Set(
            own.filter(item => item.delisted_at !== null).map(item => item.target_id)
          ).size,
          canDelete:
            !released || (pending.length === 0 && deletableFrom !== null && deletableFrom <= now),
          deletableFrom
        }
      ];
    })
  );
};

/** The archived records of a type in the given state of deletion, among those a user may see. */
export const archivedIdsIn = async (
  db: DatabaseAdapter,
  workspace: string,
  entityTypeId: string,
  state: 'deletable' | 'pending',
  reach: Pick<EntityFilter, 'in_catalogs'>
) => {
  const archived = await db.entities.listEntities(workspace, {
    entity_type_id: entityTypeId,
    status: 'archived',
    ...reach
  });
  const deletions = await loadDeletions(db, workspace, archived);
  return archived
    .filter(entity => {
      const deletion = deletions.get(entity.id)!;
      return state === 'deletable' ? deletion.canDelete : deletion.pending.length > 0;
    })
    .map(entity => entity.id);
};

/** Why a record may not be deleted, or null when it may. */
export const deletionRefusal = async (db: DatabaseAdapter, workspace: string, entity: EntityDb) => {
  const deletion = (await loadDeletions(db, workspace, [entity])).get(entity.id)!;
  if (deletion.canDelete) return null;
  if (deletion.archive === null) {
    return 'The record has been released to a channel; archive it first';
  }
  if (deletion.pending.length > 0) return 'The record has not been delisted from every channel yet';
  return `The record can be deleted from ${deletion.deletableFrom!.toISOString().slice(0, 10)}`;
};
