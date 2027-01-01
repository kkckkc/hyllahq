import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import type { ExportedEntity } from '../variants/flattenExport';
import { removeRenditionFile } from './assetRenditionStore';
import type { SentRendition } from '../channels/exportAssets';
import { publicImagePath } from './publicImages';
import { deleteStoredFiles } from './retiredFiles';

const RETIRED_JOB_TYPE = 'assets.purge-retired-renditions';

/** Time for what was being sent when a rendition was replaced to be known. */
const KEPT_MS = 7 * 86_400_000;

export const retiredRenditionsSchedule: SystemSchedule = {
  name: 'purge-retired-renditions',
  jobType: RETIRED_JOB_TYPE,
  recurrence: { type: 'daily', timeUtc: '04:15' }
};

/** The renditions of the asset, or the channel, that have a file: those in use and retired ones. */
export const renditionsWithFiles = async (
  db: DatabaseAdapter,
  workspaceId: string,
  filter: { assetIds?: readonly string[]; channel?: string }
) => [
  ...(await db.assetDelivery.listRenditions(workspaceId, filter)),
  ...(await db.assetDelivery.listRetiredRenditions(workspaceId, filter))
];

/** The channels whose renditions are kept once replaced: a target may hold a link, or be sent the file. */
export const channelsThatKeep = async (db: DatabaseAdapter, workspaceId: string) => {
  const keeping = new Set<string>();
  for (const { channel_code, public_images } of await db.assetDelivery.listChannelConfigs(
    workspaceId
  )) {
    if (public_images || (await db.deliveries.uploadsAssets(workspaceId, channel_code))) {
      keeping.add(channel_code);
    }
  }
  return keeping;
};

/**
 * The image links, and the keys of files, in what the targets of the channel hold or can go back to,
 * and in releases still to be sent.
 */
const sentImages = async (db: DatabaseAdapter, workspaceId: string, channel: string) => {
  const links = new Set<string>();
  const add = (rows: readonly ExportedEntity[]) => {
    for (const { images = [], links: linked = {}, assets = [], parent } of rows) {
      for (const { url } of Object.values(linked).flat()) if (url !== undefined) links.add(url);
      for (const asset of assets) {
        for (const { url, file } of [asset, ...(asset.renditions ?? [])] as SentRendition[]) {
          if (url !== undefined) links.add(url);
          if (file !== undefined) links.add(file.key);
        }
      }
      for (const image of [...images, ...(parent?.images ?? [])]) links.add(image);
    }
  };
  for (const target of await db.deliveries.listTargets(workspaceId, channel)) {
    const listed = await db.listings.listed(target.id);
    add(listed.map(listing => listing.row));
    const state = await db.releases.getRollbackState(target.id);
    add(Object.values(state?.rows ?? {}).flatMap(({ row }) => row ?? []));
    // What the releases it holds replaced, which a rollback sends again
    const runs = listed.flatMap(listing => (listing.release_id === null ? [] : [listing.run_id]));
    for (const receipt of await db.releases.listReceiptsOfRuns([...new Set(runs)])) {
      add(receipt.rows.flatMap(row => row.before ?? []));
    }
  }
  for (const snapshot of await db.releases.waitingSnapshots(workspaceId, channel)) {
    add(JSON.parse(snapshot) as ExportedEntity[]);
  }
  return links;
};

/** Removes the files of retired renditions and originals that nothing sent, or waiting to be, needs. */
export const createRetiredRenditionsJob = (
  db: DatabaseAdapter,
  storage: FileStorage
): AnyJobDefinition => ({
  type: RETIRED_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    const before = new Date(Date.now() - KEPT_MS);
    const retired = await db.assetDelivery.listRetiredBefore(before);
    let deleted = 0;
    const known = new Map<string, Set<string>>();
    const sentOf = async (workspaceId: string, channel: string) => {
      const key = JSON.stringify([workspaceId, channel]);
      const sent = known.get(key) ?? (await sentImages(db, workspaceId, channel));
      known.set(key, sent);
      return sent;
    };
    const channels = Map.groupBy(retired, row =>
      JSON.stringify([row.workspace_id, row.channel_code])
    );
    for (const rows of channels.values()) {
      const { workspace_id, channel_code } = rows[0]!;
      const linked = await sentOf(workspace_id, channel_code);
      for (const row of rows) {
        signal.throwIfAborted();
        if (linked.has(publicImagePath(workspace_id, row)) || linked.has(row.file_key)) continue;
        await db.assetDelivery.deleteRetiredRendition(workspace_id, row.file_key);
        await removeRenditionFile(storage, workspace_id, row.file_key);
        deleted += 1;
      }
    }
    const files = await db.assetDelivery.listRetiredFilesBefore(before);
    for (const [workspaceId, rows] of Map.groupBy(files, row => row.workspace_id)) {
      const needed = new Set<string>();
      for (const { code } of await db.locales.listChannels(workspaceId)) {
        signal.throwIfAborted();
        for (const key of await sentOf(workspaceId, code)) needed.add(key);
      }
      for (const row of rows) {
        signal.throwIfAborted();
        if (needed.has(row.file_key)) continue;
        await db.assetDelivery.deleteRetiredFile(workspaceId, row.file_key);
        await deleteStoredFiles(storage, workspaceId, [row]);
        deleted += 1;
      }
    }
    return { deleted };
  }
});
