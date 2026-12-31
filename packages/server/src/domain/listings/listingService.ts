import type { DatabaseAdapter } from '../../db/database';
import type { ExportedEntity } from '../variants/flattenExport';

/** Where each record of the workspace sits, for what lineage decides about it. */
export const loadLineage = async (db: DatabaseAdapter, workspace: string) => {
  const entities = await db.entities.listEntities(workspace, {});
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const chain = (id: string) => {
    const found = [];
    for (let entity = byId.get(id); entity; entity = byId.get(entity.parent_id ?? '')) {
      found.push(entity);
    }
    return found;
  };
  return {
    rootOf: (id: string) => chain(id).at(-1)?.id ?? id,
    isArchived: (id: string) => chain(id).some(entity => entity.status === 'archived')
  };
};

type Sent = {
  workspaceId: string;
  targetId: string;
  runId: string;
  releaseId: string | null;
  /** The version history position the rows were exported at. */
  historySequence: number | null;
  /** Of the target and the form the rows were sent in. */
  layout: string;
  at: Date;
  rows: readonly ExportedEntity[];
  unpublished: readonly string[];
  /** The file holds everything the target has, so what it leaves out is gone. */
  replaces: boolean;
  /** The product of each row, when that is known already */
  rootOf?: ((id: string) => string) | undefined;
};

/** Keeps what a target holds after a delivery that succeeded. */
export const recordListings = async (db: DatabaseAdapter, sent: Sent) => {
  const { workspaceId, targetId, runId, releaseId, historySequence, layout, at, rows, replaces } =
    sent;
  const unpublished = [...sent.unpublished];
  if (replaces) {
    const kept = new Set(rows.map(row => row.entity_id));
    for (const listing of await db.listings.listed(targetId)) {
      if (!kept.has(listing.entity_id)) unpublished.push(listing.entity_id);
    }
  }
  if (rows.length > 0) {
    const rootOf = sent.rootOf ?? (await loadLineage(db, workspaceId)).rootOf;
    await db.listings.record(
      workspaceId,
      targetId,
      rows.map(row => ({
        entity_id: row.entity_id,
        root_id: rootOf(row.entity_id),
        row,
        history_sequence: historySequence,
        layout
      })),
      runId,
      releaseId,
      at
    );
  }
  if (unpublished.length > 0) await db.listings.delist(targetId, unpublished, at);
};
