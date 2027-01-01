import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { batchesOf } from '../../utils/batches';
import { type ChannelDelivery, loadChannelEntries } from '../assets/channelAssetService';
import { publicImagePath } from '../assets/publicImages';
import { originalFile, renditionFile, type SentFile, versionFile } from '../assets/sentFiles';
import type { ExportedEntity, ExportShaping } from '../variants/flattenExport';
import { viewableLocalesOf } from '../workspace/recordAccess';

/** A rendition of an image, with a public link when the channel has them. */
export type SentRendition = {
  code: string;
  /** A path below the URL of the app. */
  url?: string;
  /** Where the file is from the data file; only in what is sent. */
  path?: string;
  width: number;
  height: number;
  /** For targets that are uploaded files; never in what is sent. */
  file?: SentFile;
};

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
  /** In the order of the channel; left out when nothing can be linked to, or uploaded. */
  renditions?: SentRendition[];
  /** The original or language version the channel sends as a file, as in a rendition. */
  path?: string;
  file?: SentFile;
};

const withRenditions = (renditions: readonly SentRendition[]) =>
  renditions.length === 0 ? {} : { renditions: [...renditions] };

/** The assets as they are for a target that is uploaded no files: with links only. */
export const withoutFiles = (assets: readonly SentAsset[]): SentAsset[] =>
  assets.map(({ file: _file, renditions = [], ...asset }) => ({
    ...asset,
    ...withRenditions(
      renditions.flatMap(({ file: _, ...rendition }) =>
        rendition.url === undefined ? [] : [rendition]
      )
    )
  }));

/**
 * The assets that the channel delivers of each record, inherited ones included: by role, and then
 * those nearest to the record first. What is held back from the channel is not among them. Alt text
 * is only taken from locales that the access reaches; without one, from all. With `files` they tell
 * which files there are to upload, also of renditions without a public link.
 */
export const resolveRecordAssets = async (
  db: DatabaseAdapter,
  { channel, locale }: Pick<ExportShaping, 'channel' | 'locale'>,
  entityIds: readonly string[],
  access?: Access,
  files = false
): Promise<Map<string, SentAsset[]>> => {
  const workspaceId = channel.workspace_id;
  const found = new Map<string, SentAsset[]>();
  for (const ids of batchesOf(new Set(entityIds))) {
    const altLocales = access && (await viewableLocalesOf(db, access, workspaceId, ids));
    const {
      config,
      roleOrder,
      renditions,
      files: localeFiles,
      entries
    } = await loadChannelEntries(
      db,
      workspaceId,
      ids,
      channel.code,
      locale,
      altLocales && (id => altLocales.get(id) ?? [])
    );
    const linksOf = (assetId: string): SentRendition[] => {
      if (!config.public_images && !files) return [];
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
                ...(config.public_images ? { url: publicImagePath(workspaceId, row) } : {}),
                width: row.width,
                height: row.height,
                ...(files ? { file: renditionFile(row) } : {})
              }
            ];
      });
    };
    const fileOf = ({ asset, as, version_locale }: ChannelDelivery['entries'][number]) => {
      if (!files || as !== 'file') return {};
      const version = localeFiles
        .get(asset.id)
        ?.find(file => file.purpose === 'version' && file.locale === version_locale);
      return { file: version === undefined ? originalFile(asset) : versionFile(version) };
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
        delivered.map(entry => {
          const { asset, alt } = entry;
          const role = entry.link.role_code;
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
            ...withRenditions(links),
            ...fileOf(entry)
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
  access?: Access,
  files = false
): Promise<ExportedEntity[]> => {
  const assets = await resolveRecordAssets(
    db,
    shaping,
    rows.map(row => row.entity_id),
    access,
    files
  );
  return rows.map(row => ({ ...row, assets: assets.get(row.entity_id) ?? [] }));
};
