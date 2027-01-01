import type { AssetPart, AssetsSource } from '@hyllahq/api-types/deliveryColumns';
import type { SentAsset } from '../channels/exportAssets';
import { freeName } from '../channels/fieldNames';
import { joinLinks, type LinkForm } from './linkValues';

type AssetRow = { assets?: readonly SentAsset[] | undefined };

/** The row for a receiver that is sent no assets. */
export const withoutAssets = <T extends AssetRow>({ assets: _assets, ...row }: T) =>
  row as Omit<T, 'assets'>;

/**
 * The row with URLs that can be fetched. Without the URL of the app nothing can be, so there are
 * none.
 */
export const withAssetUrls = <T extends AssetRow>(row: T, publicAppUrl: string | undefined): T =>
  row.assets === undefined
    ? row
    : {
        ...row,
        assets: row.assets.map(({ renditions, ...asset }) =>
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
      };

const partOf = (asset: SentAsset, part: AssetPart, rendition?: string) => {
  if (part !== 'url') return asset[part];
  const { renditions = [] } = asset;
  return (
    rendition === undefined ? renditions[0] : renditions.find(({ code }) => code === rendition)
  )?.url;
};

/** The one text of an asset that says most. */
const cellOf = (asset: SentAsset) => partOf(asset, 'url') ?? asset.name ?? asset.id;

/**
 * What a column holds of the assets of a record. Several are a list in JSON and one text in CSV, in
 * which one without the part is empty. Undefined when there is nothing to send.
 */
export const assetsValue = (
  { role, kind, first = false, part, rendition }: Omit<AssetsSource, 'type'>,
  assets: readonly SentAsset[] = [],
  form: LinkForm
): unknown => {
  const chosen = assets.filter(
    asset =>
      (role === undefined || asset.role === role) && (kind === undefined || asset.kind === kind)
  );
  const sentOf = (asset: SentAsset) =>
    part === undefined ? (form === 'json' ? asset : cellOf(asset)) : partOf(asset, part, rendition);
  if (first) return chosen[0] && sentOf(chosen[0]);
  const values = chosen.map(sentOf);
  if (values.every(value => value === undefined)) return undefined;
  return form === 'json'
    ? values.map(value => value ?? null)
    : joinLinks(values as (string | undefined)[]);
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
