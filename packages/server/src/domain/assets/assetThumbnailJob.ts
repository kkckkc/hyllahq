import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { DatabaseAdapter } from '../../db/database';
import { FileNotFoundError, type FileStorage, streamOf } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';
import type { JobDefinition } from '../jobs/jobDefinition';
import type { DamAccess } from './damService';
import { openAssetFile } from './assetOriginal';
import { THUMBNAIL_SCOPE } from './assetService';
import { renderThumbnail, ThumbnailUnavailable } from './assetThumbnail';
import {
  type AssetThumbnailPayload,
  assetThumbnailJob,
  needsThumbnail
} from './assetThumbnailQueue';

const logger = createLogger('asset-thumbnail');

export const createAssetThumbnailJob = (
  db: DatabaseAdapter,
  storage: FileStorage,
  access: DamAccess
): JobDefinition<AssetThumbnailPayload> => ({
  ...assetThumbnailJob,
  handler: async context => {
    const { workspaceId, assetId, fileKey } = context.payload;
    const { signal } = context;
    const asset = await db.assets.getAsset(workspaceId, assetId);
    if (asset === null || asset.file_key !== fileKey || !needsThumbnail(asset)) {
      return { skipped: true };
    }

    const directory = await mkdtemp(join(tmpdir(), 'hyllahq-thumbnail-'));
    let thumbnail: Uint8Array;
    try {
      const path = join(directory, asset.kind === 'video' ? 'original.mp4' : 'original.pdf');
      const source = await openAssetFile(storage, workspaceId, asset, access);
      const hash = createHash('sha256');
      let size = 0;
      const check = new Transform({
        transform: (chunk: Buffer, _, callback) => {
          size += chunk.length;
          if (size > asset.size) {
            callback(new ThumbnailUnavailable('The original file has changed'));
            return;
          }
          hash.update(chunk);
          callback(null, chunk);
        }
      });
      await pipeline(
        Readable.fromWeb(source as NodeReadableStream<Uint8Array>),
        check,
        createWriteStream(path),
        { signal }
      );
      if (hash.digest('hex') !== asset.sha256) {
        throw new ThumbnailUnavailable('The original file has changed');
      }
      thumbnail = await renderThumbnail(path, asset.content_type, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof ThumbnailUnavailable ||
        (error instanceof FileNotFoundError &&
          (asset.dam !== null ||
            (await db.assets.getAsset(workspaceId, assetId))?.file_key !== fileKey))
      ) {
        logger.warn(`Skipped thumbnail for asset ${assetId}: ${error.message}`);
        return { skipped: true };
      }
      throw error;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }

    let published = false;
    await context.commitChunk(async tx => {
      signal.throwIfAborted();
      // The conditional update locks this file version until the small storage write commits.
      // Readers only see the flag after the thumbnail is in storage.
      published = await tx.assets.markThumbnailAvailable(workspaceId, assetId, fileKey);
      if (published) {
        await storage.write(workspaceId, THUMBNAIL_SCOPE, fileKey, streamOf(thumbnail));
        signal.throwIfAborted();
      }
      return {
        done: 1,
        changed: published ? 1 : 0,
        unchanged: published ? 0 : 1,
        checkpoint: null
      };
    });
    return published ? { rendered: 1 } : { skipped: true };
  }
});
