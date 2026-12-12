import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import { createLogger } from '../../utils/logger';
import { findDuplicate } from './assetDuplicates';
import { readImage } from './assetMetadata';
import { ASSET_SCOPE } from './assetService';

const logger = createLogger('assets');

export const ASSET_PHASH_JOB_TYPE = 'assets.hash-images';

/** How many images are hashed in one run, so that a large library is worked through over days. */
const BATCH_SIZE = 200;

export const assetPhashSchedule: SystemSchedule = {
  name: 'hash-asset-images',
  jobType: ASSET_PHASH_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '03:00' }
};

/**
 * Gives the images that were uploaded before duplicates were detected a perceptual hash, and
 * flags those that duplicate an older asset. An image is only flagged against an older one, so
 * that two copies are not flagged as duplicates of each other. Returns how many were hashed.
 */
export const hashExistingImages = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  batchSize = BATCH_SIZE
) => {
  let hashed = 0;
  for (const workspace of await db.workspaces.listWorkspaces()) {
    for (const image of await db.assets.listImagesWithoutPhash(workspace.id, batchSize)) {
      try {
        const { phash } = await readImage(
          await storage.read(workspace.id, ASSET_SCOPE, image.file_key)
        );
        const match = image.duplicate_dismissed
          ? null
          : await findDuplicate(db, workspace.id, {
              sha256: image.sha256,
              phash,
              excludeId: image.id
            });
        const original = match === null ? null : await db.assets.getAsset(workspace.id, match.id);
        const older =
          original !== null &&
          (original.created_at < image.created_at ||
            (original.created_at.getTime() === image.created_at.getTime() &&
              original.id < image.id));
        await db.assets.setDuplicateInfo(workspace.id, image.id, {
          phash,
          duplicate_of: older ? match!.id : null,
          duplicate_kind: older ? match!.kind : null
        });
        hashed += 1;
      } catch (error) {
        // A damaged or missing file is left without a hash, and tried again in the next run
        logger.error(`Could not hash the image ${image.id}`, error);
      }
    }
  }
  return hashed;
};

export const createAssetPhashJob = (
  db: DatabaseAdapter,
  storage: FileStorage
): AnyJobDefinition => ({
  type: ASSET_PHASH_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async () => ({ hashed: await hashExistingImages(db, storage) })
});
