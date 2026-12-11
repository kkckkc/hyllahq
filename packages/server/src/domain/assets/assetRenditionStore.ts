import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';
import { enqueueJob } from '../jobs/enqueueJob';
import type { AssetRenditionDb } from './db/assetDeliveryDatabase';

const logger = createLogger('asset-render');

export const RENDITION_SCOPE = 'asset-renditions';

export const ASSET_RENDER_JOB_TYPE = 'assets.render';

const payloadSchema = z.object({ workspaceId: z.string(), assetId: z.string() });
export type AssetRenderPayload = z.infer<typeof payloadSchema>;

/** What is needed to queue a run; the worker has the handler. */
export const assetRenderJob = { type: ASSET_RENDER_JOB_TYPE, payloadSchema, maxAttempts: 3 };

/**
 * Queues the generation of an image's renditions. Run it in the transaction that changes the
 * image, so that it is queued only if the change is kept. Runs are safe to repeat and do nothing
 * when everything is up to date, so they are not deduplicated.
 */
export const enqueueRenditions = (db: DatabaseAdapter, workspaceId: string, assetId: string) =>
  enqueueJob(db, assetRenderJob, { workspaceId, assetId });

export const removeRenditionFile = async (
  storage: FileStorage,
  workspaceId: string,
  fileKey: string
) => {
  try {
    await storage.delete(workspaceId, RENDITION_SCOPE, fileKey);
  } catch (error) {
    logger.error(`Could not remove rendition file ${fileKey}`, error);
  }
};

/** Removes the files of renditions, for when their asset or channel is gone. */
export const removeRenditionFiles = async (
  storage: FileStorage,
  workspaceId: string,
  renditions: readonly Pick<AssetRenditionDb, 'file_key'>[]
) => {
  for (const { file_key } of renditions) await removeRenditionFile(storage, workspaceId, file_key);
};
