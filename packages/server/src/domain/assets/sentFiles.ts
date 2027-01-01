import { createHash } from 'node:crypto';
import { ASSET_SCOPE, EXTENSIONS } from './assetService';
import { LOCALE_FILE_SCOPE } from './assetLocaleFiles';
import { RENDITION_SCOPE } from './assetRenditionStore';
import type { AssetRenditionDb } from './db/assetDeliveryDatabase';
import type { AssetLocaleFileDb, AssetRowDb } from './db/assetsDatabase';

/** A file of an asset as it was when a row was made, which a target can be uploaded. */
export type SentFile = {
  scope: string;
  key: string;
  /** What it is called at the receiver. Another content makes it another name. */
  name: string;
  size: number;
  content_type: string;
  /** Of its content; null for a rendition, of which that is not kept. */
  sha256: string | null;
};

/** Enough of a hash to tell the contents one asset has had apart. */
const HASH_LENGTH = 16;

const nameOf = (parts: readonly string[], hash: string, contentType: string) => {
  const name = [...parts, hash.slice(0, HASH_LENGTH)]
    .map(part => part.replace(/[^A-Za-z0-9_-]/g, '_'))
    .join('-');
  return `${name}.${EXTENSIONS[contentType] ?? 'bin'}`;
};

/** Named by what it was made from and how, so that rendering it again does not change its name. */
export const renditionFile = (row: AssetRenditionDb): SentFile => ({
  scope: RENDITION_SCOPE,
  key: row.file_key,
  name: nameOf(
    [row.asset_id, row.rendition_code],
    createHash('sha256').update(`${row.source_sha256}\0${row.spec}`).digest('hex'),
    row.content_type
  ),
  size: row.size,
  content_type: row.content_type,
  sha256: null
});

export const originalFile = (asset: AssetRowDb): SentFile => ({
  scope: ASSET_SCOPE,
  key: asset.file_key,
  name: nameOf([asset.id], asset.sha256, asset.content_type),
  size: asset.size,
  content_type: asset.content_type,
  sha256: asset.sha256
});

export const versionFile = (file: AssetLocaleFileDb): SentFile => ({
  scope: LOCALE_FILE_SCOPE,
  key: file.file_key,
  name: nameOf([file.asset_id, file.locale], file.sha256, file.content_type),
  size: file.size,
  content_type: file.content_type,
  sha256: file.sha256
});
