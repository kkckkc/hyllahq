import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { batchesOf } from '../../utils/batches';
import { loadChannelEntries } from '../assets/channelAssetService';
import { publicImagePath } from '../assets/publicImages';
import type { ExportedEntity, ExportShaping } from '../variants/flattenExport';
import { viewableLocalesOf } from '../workspace/recordAccess';

/** A rendition of an image with a public link. `url` is a path below the URL of the app. */
export type SentRendition = { code: string; url: string; width: number; height: number };

/** An asset of a record as it is when a row is made. */
export type SentAsset = {
  id: string;
  kind: 'image' | 'video' | 'document';
  role: string;
  /** Its place among those of the record in the role, from 1. */
  order: number;
  name: string;
  /** In the language of the row, or those it falls back to. */
  alt?: string;
  /** In the order of the channel; left out when nothing can be linked to. */
  renditions?: SentRendition[];
};

/**
 * The assets that the channel delivers of each record, inherited ones included: by role, and then
 * those nearest to the record first. What is held back from the channel is not among them. Alt text
 * is only taken from locales that the access reaches; without one, from all.
 */
export const resolveRecordAssets = async (
  db: DatabaseAdapter,
  { channel, locale }: Pick<ExportShaping, 'channel' | 'locale'>,
  entityIds: readonly string[],
  access?: Access
): Promise<Map<string, SentAsset[]>> => {
  const workspaceId = channel.workspace_id;
  const found = new Map<string, SentAsset[]>();
  for (const ids of batchesOf(new Set(entityIds))) {
    const altLocales = access && (await viewableLocalesOf(db, access, workspaceId, ids));
    const { config, roleOrder, renditions, entries } = await loadChannelEntries(
      db,
      workspaceId,
      ids,
      channel.code,
      locale,
      altLocales && (id => altLocales.get(id) ?? [])
    );
    const linksOf = (assetId: string): SentRendition[] => {
      if (!config.public_images) return [];
      const made = new Map(
        (renditions.get(assetId) ?? []).map(row => [row.rendition_code, row] as const)
      );
      return config.renditions.flatMap(({ code }) => {
        const row = made.get(code);
        return row === undefined
          ? []
          : [
              {
                code,
                url: publicImagePath(workspaceId, row),
                width: row.width,
                height: row.height
              }
            ];
      });
    };
    for (const id of ids) {
      const placed = new Map<string, number>();
      const delivered = (entries.get(id) ?? [])
        .filter(entry => entry.delivered)
        .toSorted(
          (a, b) => (roleOrder.get(a.link.role_code) ?? 0) - (roleOrder.get(b.link.role_code) ?? 0)
        );
      found.set(
        id,
        delivered.map(({ asset, link: { role_code: role }, alt }) => {
          const order = (placed.get(role) ?? 0) + 1;
          placed.set(role, order);
          const links = asset.kind === 'image' ? linksOf(asset.id) : [];
          return {
            id: asset.id,
            kind: asset.kind,
            role,
            order,
            name: asset.name,
            ...(alt === null ? {} : { alt }),
            ...(links.length === 0 ? {} : { renditions: links })
          };
        })
      );
    }
  }
  return found;
};

/** The rows with the assets of their records, for the files that list them. */
export const withAssets = async (
  db: DatabaseAdapter,
  shaping: ExportShaping,
  rows: readonly ExportedEntity[],
  access?: Access
): Promise<ExportedEntity[]> => {
  const assets = await resolveRecordAssets(
    db,
    shaping,
    rows.map(row => row.entity_id),
    access
  );
  return rows.map(row => ({ ...row, assets: assets.get(row.entity_id) ?? [] }));
};
