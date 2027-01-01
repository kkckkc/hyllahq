import type { AssetPart, AssetsSource } from '@hyllahq/api-types/deliveryColumns';
import type { SentFile } from '../assets/sentFiles';
import { type SentAsset, type SentRendition, withoutFiles } from '../channels/exportAssets';
import { freeName } from '../channels/fieldNames';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { joinLinks, type LinkForm } from './linkValues';

type AssetRow = { assets?: readonly SentAsset[] | undefined };

/** The row for a receiver that is sent no assets. */
export const withoutAssets = <T extends AssetRow>({ assets: _assets, ...row }: T) =>
  row as Omit<T, 'assets'>;

/** The row for a target with the folder, or without one: then it has no files to upload. */
export const forFolder = <T extends AssetRow>(row: T, folder: string | null): T =>
  folder !== null || row.assets === undefined ? row : { ...row, assets: withoutFiles(row.assets) };

/**
 * The row with what its assets are found by: the path of each file that is uploaded to the folder,
 * or without a folder URLs that can be fetched. Without the URL of the app nothing can be, so there
 * are none.
 */
export const withAssetRefs = <T extends AssetRow>(
  row: T,
  publicAppUrl: string | undefined,
  folder: string | null
): T => {
  if (row.assets === undefined) return row;
  const pathOf = ({ name }: SentFile) => `${folder}/${name}`;
  const assets =
    folder === null
      ? withoutFiles(row.assets).map(({ renditions, ...asset }) =>
          renditions === undefined || publicAppUrl === undefined
            ? asset
            : {
                ...asset,
                renditions: renditions.map(rendition => ({
                  ...rendition,
                  url: `${publicAppUrl}${rendition.url}`
                }))
              }
        )
      : row.assets.map(({ file, renditions = [], ...asset }) => {
          const uploaded = renditions.flatMap(({ file: made, url: _url, code, ...size }) =>
            made === undefined ? [] : [{ code, path: pathOf(made), ...size }]
          );
          return {
            ...asset,
            ...(uploaded.length === 0 ? {} : { renditions: uploaded }),
            ...(file === undefined ? {} : { path: pathOf(file) })
          };
        });
  return { ...row, assets };
};

/** The rendition that stands for an image: the one asked for, or else the first. */
const renditionOf = ({ renditions = [] }: SentAsset, code: string | undefined) =>
  code === undefined ? renditions[0] : renditions.find(rendition => rendition.code === code);

/** Only one of them is there. */
const hrefOf = ({ url, path }: Pick<SentRendition, 'url' | 'path'>) => path ?? url;

const partOf = (asset: SentAsset, part: AssetPart, rendition?: string) => {
  if (part !== 'url') return asset[part];
  const made = renditionOf(asset, rendition);
  return made === undefined ? (rendition === undefined ? asset.path : undefined) : hrefOf(made);
};

/** The one text of an asset that says most. */
const cellOf = (asset: SentAsset) => partOf(asset, 'url') ?? asset.name ?? asset.id;

const chosenBy = (
  { role, kind }: Pick<AssetsSource, 'role' | 'kind'>,
  assets: readonly SentAsset[]
) =>
  assets.filter(
    asset =>
      (role === undefined || asset.role === role) && (kind === undefined || asset.kind === kind)
  );

/**
 * What a column holds of the assets of a record. Several are a list in JSON and one text in CSV, in
 * which one without the part is empty. Undefined when there is nothing to send.
 */
export const assetsValue = (
  { role, kind, first = false, part, rendition }: Omit<AssetsSource, 'type'>,
  assets: readonly SentAsset[] = [],
  form: LinkForm
): unknown => {
  const chosen = chosenBy({ role, kind }, assets);
  const sentOf = (asset: SentAsset) =>
    part === undefined ? (form === 'json' ? asset : cellOf(asset)) : partOf(asset, part, rendition);
  if (first) return chosen[0] && sentOf(chosen[0]);
  const values = chosen.map(sentOf);
  if (values.every(value => value === undefined)) return undefined;
  return form === 'json'
    ? values.map(value => value ?? null)
    : joinLinks(values as (string | undefined)[]);
};

/** A file that a row refers to, and the asset it is of. */
export type ReferredFile = SentFile & { asset_id: string; asset_name: string };

/** The files whose paths are in what the target is sent of the row, as `assetsValue` has them. */
export const referredFiles = (
  { assets = [] }: AssetRow,
  { format, output_template }: Pick<DeliveryTargetDb, 'format' | 'output_template'>
): ReferredFile[] => {
  const whole = (asset: SentAsset) => [
    ...(asset.renditions ?? []).map(({ file }) => file),
    asset.file
  ];
  const one = (asset: SentAsset, code?: string) => [
    renditionOf(asset, code)?.file ?? (code === undefined ? asset.file : undefined)
  ];
  const sources: Omit<AssetsSource, 'type'>[] = output_template?.flatMap(({ source }) =>
    source.type === 'assets' ? [source] : []
  ) ?? [{}];
  const found = sources.flatMap(({ first = false, part, rendition, ...which }) => {
    if (part !== undefined && part !== 'url') return [];
    const chosen = chosenBy(which, assets);
    return (first ? chosen.slice(0, 1) : chosen).flatMap(asset =>
      (part === undefined && format === 'json' ? whole(asset) : one(asset, rendition)).flatMap(
        file =>
          file === undefined ? [] : [{ ...file, asset_id: asset.id, asset_name: asset.name }]
      )
    );
  });
  return [...new Map(found.map(file => [file.name, file])).values()];
};

/**
 * The columns that a CSV file without a layout has for the assets of its rows: one for each role
 * that any row has an asset in, and one for the alt text of its images. They give way to the names
 * that are taken.
 */
export const assetColumnsOf = (rows: readonly AssetRow[], taken: Iterable<string> = []) => {
  const used = new Set(taken);
  const assets = rows.flatMap(row => row.assets ?? []);
  const pictured = new Set(assets.flatMap(({ kind, role }) => (kind === 'image' ? [role] : [])));
  return [...new Set(assets.map(({ role }) => role))].sort().flatMap(role => {
    const column = (wanted: string, part?: AssetPart) => {
      const name = freeName(wanted, used);
      used.add(name);
      return {
        name,
        cellFor: (row: AssetRow) =>
          assetsValue({ role, ...(part && { part }) }, row.assets, 'csv') as string | undefined
      };
    };
    return [
      column(`asset_${role}`),
      ...(pictured.has(role) ? [column(`asset_${role}_alt`, 'alt')] : [])
    ];
  });
};
