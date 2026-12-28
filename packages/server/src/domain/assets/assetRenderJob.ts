import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { bytesOf, FileNotFoundError, type FileStorage, streamOf } from '../../storage/fileStorage';
import type { AnyJobDefinition, JobDefinition } from '../jobs/jobDefinition';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { PermanentJobError } from '../jobs/jobRetry';
import { createAssetPhashJob } from './assetPhashJob';
import { createAssetThumbnailJob } from './assetThumbnailJob';
import { createAssetRightsJob } from './assetRightsJob';
import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { openAssetFile } from './assetOriginal';
import { hasWhiteBackground, renderRendition } from './assetRenditions';
import {
  type AssetRenderPayload,
  assetRenderJob,
  RENDITION_SCOPE,
  removeRenditionFile
} from './assetRenditionStore';
import { createAssetDamSyncJob } from './damSyncJob';
import { createRetiredRenditionsJob } from './retiredRenditions';
import { renditionSpec } from './resolveChannelAssets';

/**
 * Generates the renditions every channel takes of an image, from its current file, stores them
 * and records them, and removes those no channel takes any more. It also checks whether the image
 * has a white background. A rendition is made again when the file it was made from or its settings
 * have changed. The file it had is kept while the channel has public links, as a target may hold one.
 */
export const createAssetRenderJob = (
  db: DatabaseAdapter,
  storage: FileStorage,
  dam: { external?: ExternalConnectorEnv | undefined; maxFileBytes: number } = {
    maxFileBytes: Number.MAX_SAFE_INTEGER
  }
): JobDefinition<AssetRenderPayload> => ({
  ...assetRenderJob,
  handler: async context => {
    const { workspaceId, assetId } = context.payload;
    const asset = await db.assets.getAsset(workspaceId, assetId);
    // Deleted since it was queued
    if (asset === null || asset.kind !== 'image') return { skipped: true };

    const [configs, existing, white] = await Promise.all([
      db.assetDelivery.listChannelConfigs(workspaceId),
      db.assetDelivery.listRenditions(workspaceId, { assetIds: [assetId] }),
      db.assetDelivery.listWhiteBackground(workspaceId, [assetId])
    ]);
    const wanted = configs.flatMap(config =>
      config.renditions.map(rendition => ({ channel: config.channel_code, rendition }))
    );
    const linkable = new Set(
      configs.filter(config => config.public_images).map(config => config.channel_code)
    );
    const key = (channel: string, code: string) => `${channel}\u0000${code}`;
    const current = new Map(existing.map(row => [key(row.channel_code, row.rendition_code), row]));
    const wantedKeys = new Set(wanted.map(w => key(w.channel, w.rendition.code)));
    const todo = wanted.filter(({ channel, rendition }) => {
      const row = current.get(key(channel, rendition.code));
      return (
        row === undefined ||
        row.source_sha256 !== asset.sha256 ||
        row.spec !== renditionSpec(rendition)
      );
    });
    const stale = existing.filter(
      row => !wantedKeys.has(key(row.channel_code, row.rendition_code))
    );
    const needsWhiteCheck = !white.has(assetId) || todo.length > 0;
    if (todo.length === 0 && stale.length === 0 && !needsWhiteCheck) return { rendered: 0 };

    let source: Uint8Array;
    try {
      source = await bytesOf(await openAssetFile(storage, workspaceId, asset, { db, ...dam }));
    } catch (error) {
      // The DAM no longer has it; what was rendered before stays
      if (asset.dam !== null && error instanceof FileNotFoundError) return { skipped: true };
      // The file was replaced and removed while this ran; the replacement queued its own run
      if ((await db.assets.getAsset(workspaceId, assetId))?.file_key !== asset.file_key) {
        return { skipped: true };
      }
      throw error;
    }
    // The DAM has a newer file than the one known here, which the next synchronisation takes
    if (asset.dam !== null && createHash('sha256').update(source).digest('hex') !== asset.sha256) {
      return { skipped: true };
    }

    if (needsWhiteCheck) {
      try {
        await db.assetDelivery.setWhiteBackground(
          workspaceId,
          assetId,
          await hasWhiteBackground(source)
        );
      } catch (error) {
        throw new PermanentJobError(`The image could not be read: ${(error as Error).message}`);
      }
    }

    if (needsWhiteCheck) {
      // Rules on white backgrounds count towards the readiness of the records with the image
      const links = await db.assetLinks.listLinksOfAsset(workspaceId, assetId);
      await refreshCompletenessBelow(
        db,
        workspaceId,
        links.map(link => link.entity_id)
      );
    }

    for (const row of stale) {
      await context.commitChunk(async tx => {
        if (linkable.has(row.channel_code)) {
          await tx.assetDelivery.retireRendition(row, new Date());
        }
        await tx.assetDelivery.deleteRendition(
          workspaceId,
          assetId,
          row.channel_code,
          row.rendition_code
        );
        return { done: 1, changed: 1, checkpoint: null };
      });
      if (!linkable.has(row.channel_code)) {
        await removeRenditionFile(storage, workspaceId, row.file_key);
      }
    }

    let rendered = 0;
    for (const { channel, rendition } of todo) {
      if (context.signal.aborted) break;
      let image: Awaited<ReturnType<typeof renderRendition>>;
      try {
        image = await renderRendition(source, rendition);
      } catch (error) {
        throw new PermanentJobError(`The image could not be rendered: ${(error as Error).message}`);
      }
      const fileKey = randomUUID();
      await storage.write(workspaceId, RENDITION_SCOPE, fileKey, streamOf(image.bytes));
      const previous = current.get(key(channel, rendition.code));
      try {
        await context.commitChunk(async tx => {
          // The file may have been replaced since; a rendition of the old one is not kept
          const latest = await tx.assets.getAsset(workspaceId, assetId);
          if (latest?.sha256 !== asset.sha256) return { done: 1, unchanged: 1, checkpoint: null };
          if (previous !== undefined && linkable.has(channel)) {
            await tx.assetDelivery.retireRendition(previous, new Date());
          }
          await tx.assetDelivery.upsertRendition({
            workspace_id: workspaceId,
            asset_id: assetId,
            channel_code: channel,
            rendition_code: rendition.code,
            file_key: fileKey,
            content_type: image.contentType,
            width: image.width,
            height: image.height,
            size: image.bytes.byteLength,
            source_sha256: asset.sha256,
            spec: renditionSpec(rendition),
            created_at: new Date()
          });
          return { done: 1, changed: 1, checkpoint: null };
        });
      } catch (error) {
        await removeRenditionFile(storage, workspaceId, fileKey);
        throw error;
      }
      if (previous !== undefined && !linkable.has(channel))
        await removeRenditionFile(storage, workspaceId, previous.file_key);
      rendered += 1;
    }
    return { rendered, removed: stale.length };
  }
});

export const createAssetJobs = (
  db: DatabaseAdapter,
  storage: FileStorage,
  { maxFileBytes }: { maxFileBytes: number },
  external?: ExternalConnectorEnv
): AnyJobDefinition[] => [
  createAssetDamSyncJob(db, storage, maxFileBytes, external),
  createAssetRenderJob(db, storage, { external, maxFileBytes }),
  createAssetThumbnailJob(db, storage, { db, external, maxFileBytes }),
  createAssetRightsJob(db),
  createRetiredRenditionsJob(db, storage),
  createAssetPhashJob(db, storage)
];
