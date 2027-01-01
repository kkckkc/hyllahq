import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import type { AnyJobDefinition } from '../jobs/jobDefinition';
import type { SystemSchedule } from '../jobs/scheduling';
import type { ExportedEntity } from '../variants/flattenExport';
import { removeRenditionFile } from './assetRenditionStore';
import { publicImagePath } from './publicImages';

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

/** The image links in what the targets of the channel hold or can go back to, and in releases still to be sent. */
const linkedImages = async (db: DatabaseAdapter, workspaceId: string, channel: string) => {
  const links = new Set<string>();
  const add = (rows: readonly ExportedEntity[]) => {
    for (const { images = [], links: linked = {}, assets = [], parent } of rows) {
      for (const { url } of Object.values(linked).flat()) if (url !== undefined) links.add(url);
      for (const { renditions = [] } of assets) for (const { url } of renditions) links.add(url);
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

/** Removes the files of retired renditions that nothing sent, or waiting to be, links to. */
export const createRetiredRenditionsJob = (
  db: DatabaseAdapter,
  storage: FileStorage
): AnyJobDefinition => ({
  type: RETIRED_JOB_TYPE,
  payloadSchema: z.object({}),
  handler: async ({ signal }) => {
    const retired = await db.assetDelivery.listRetiredBefore(new Date(Date.now() - KEPT_MS));
    let deleted = 0;
    const channels = Map.groupBy(retired, row =>
      JSON.stringify([row.workspace_id, row.channel_code])
    );
    for (const rows of channels.values()) {
      const { workspace_id, channel_code } = rows[0]!;
      const linked = await linkedImages(db, workspace_id, channel_code);
      for (const row of rows) {
        signal.throwIfAborted();
        if (linked.has(publicImagePath(workspace_id, row))) continue;
        await db.assetDelivery.deleteRetiredRendition(workspace_id, row.file_key);
        await removeRenditionFile(storage, workspace_id, row.file_key);
        deleted += 1;
      }
    }
    return { deleted };
  }
});
