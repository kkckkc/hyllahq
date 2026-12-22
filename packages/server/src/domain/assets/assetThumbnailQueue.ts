import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import { enqueueJob } from '../jobs/enqueueJob';
import type { AssetDb } from './db/assetsDatabase';

const payloadSchema = z.object({
  workspaceId: z.string(),
  assetId: z.string(),
  fileKey: z.string()
});

export type AssetThumbnailPayload = z.infer<typeof payloadSchema>;

export const assetThumbnailJob = { type: 'assets.thumbnail', payloadSchema, maxAttempts: 3 };

export const needsThumbnail = (file: Pick<AssetDb, 'content_type' | 'has_thumbnail'>) =>
  !file.has_thumbnail &&
  (file.content_type === 'video/mp4' || file.content_type === 'application/pdf');

/** Queue with the transaction that introduces the file. The run belongs to that version. */
export const enqueueThumbnail = async (
  db: DatabaseAdapter,
  workspaceId: string,
  assetId: string,
  file: Pick<AssetDb, 'content_type' | 'has_thumbnail' | 'file_key'>
) => {
  if (!needsThumbnail(file)) return;
  await enqueueJob(db, assetThumbnailJob, { workspaceId, assetId, fileKey: file.file_key });
};
