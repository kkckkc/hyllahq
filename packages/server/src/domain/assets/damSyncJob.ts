import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { removeFiles, removeReplacedFile, swapAssetFile } from './assetService';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { connectedDam, detailsFromDam, fetchDamFile, getDamAsset } from './damService';
import { type AssetDamLinkDb, assetOf } from './db/assetsDatabase';

const logger = createLogger('assets');

export const ASSET_DAM_SYNC_JOB_TYPE = 'assets.sync-dam';

export const assetDamSyncSchedule: SystemSchedule = {
  name: 'sync-dam-assets',
  jobType: ASSET_DAM_SYNC_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '04:00' }
};

/** Brings one linked asset up to date with its DAM. Returns whether anything of it changed. */
const syncLink = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  maxBytes: number,
  link: AssetDamLinkDb,
  external: ExternalConnectorEnv | undefined
) => {
  const { workspace_id: workspaceId, asset_id: assetId } = link;
  const connected = await connectedDam(
    { db, external, maxFileBytes: maxBytes },
    link.connector,
    workspaceId
  );
  const info = await getDamAsset(connected, link.external_id);
  const synced = { synced_at: new Date(), error: null };
  if (info === null) {
    await db.assets.putDamLink({ ...link, ...synced, missing: true });
    return !link.missing;
  }
  const file =
    info.revision === link.revision
      ? null
      : await fetchDamFile(storage, workspaceId, connected, info, maxBytes);
  let replaced: string | null = null;
  let used = false;
  try {
    return await db.core.transaction(async tx => {
      // Take the workspace write lock, so that what is compared is what is changed
      await openChangeSet(tx, { workspaceId, actor: null });
      const current = await tx.assets.getAsset(workspaceId, assetId);
      // Deleted while the DAM was read
      if (current === null) return false;
      // What the DAM added or removed since last time; tags added here stay
      const removed = new Set(link.dam_tags.filter(tag => !info.tags.includes(tag)));
      const added = info.tags.filter(tag => !link.dam_tags.includes(tag));
      const changes = {
        ...detailsFromDam(info),
        tags: [...new Set([...current.tags.filter(tag => !removed.has(tag)), ...added])].sort()
      };
      const changed = Object.entries(changes).some(
        ([field, value]) => !isDeepStrictEqual(current[field as keyof typeof changes], value)
      );
      if (file !== null) {
        await swapAssetFile(tx, current.updated_by, current, file, changes);
        replaced = current.file_key;
        used = true;
      } else if (changed) {
        await tx.assets.updateAsset({ ...assetOf(current), ...changes, updated_at: new Date() });
      }
      // An expired asset is not delivered, which the rules of a channel see
      if (current.expires_at !== info.expires_at) {
        const links = await tx.assetLinks.listLinksOfAsset(workspaceId, assetId);
        await refreshCompletenessBelow(
          tx,
          workspaceId,
          links.map(one => one.entity_id)
        );
      }
      await tx.assets.putDamLink({
        ...link,
        ...synced,
        revision: info.revision,
        dam_tags: info.tags,
        missing: false
      });
      return file !== null || changed || link.missing;
    });
  } catch (error) {
    used = false;
    replaced = null;
    throw error;
  } finally {
    if (file !== null && !used) await removeFiles(storage, workspaceId, file);
    if (replaced !== null) {
      await removeReplacedFile(db, storage, workspaceId, {
        asset_id: assetId,
        file_key: replaced
      });
    }
  }
};

/**
 * Brings every asset linked from a DAM up to date. One that fails says why and is tried again in
 * the next run; the others go on. Assets received from another workspace follow its publications.
 */
export const syncDamAssets = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  maxBytes: number,
  signal?: AbortSignal,
  external?: ExternalConnectorEnv
) => {
  const result = { checked: 0, changed: 0, failed: 0 };
  for (const workspace of await db.workspaces.listWorkspaces()) {
    for (const link of await db.assets.listDamLinks(workspace.id)) {
      if (signal?.aborted) return result;
      if (link.received) continue;
      result.checked += 1;
      try {
        if (await syncLink(db, storage, maxBytes, link, external)) result.changed += 1;
      } catch (error) {
        result.failed += 1;
        logger.error(`Could not synchronize the asset ${link.asset_id} with its DAM`, error);
        // Unless the asset has been deleted since
        if ((await db.assets.getAsset(workspace.id, link.asset_id)) !== null) {
          await db.assets.putDamLink({
            ...link,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
    }
  }
  return result;
};

export const createAssetDamSyncJob = (
  db: DatabaseAdapter,
  storage: FileStorage,
  maxBytes: number,
  external?: ExternalConnectorEnv
): AnyJobDefinition => ({
  type: ASSET_DAM_SYNC_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async context => syncDamAssets(db, storage, maxBytes, context.signal, external)
});
