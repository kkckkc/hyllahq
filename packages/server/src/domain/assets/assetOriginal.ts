import { findDam } from '../../plugins/extensions';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { ASSET_SCOPE } from './assetService';
import type { AssetRowDb } from './db/assetsDatabase';

/** How long reading a file from a DAM may take, the download of it included. */
const READ_TIMEOUT_MS = 10 * 60_000;

/**
 * The original file of an asset: from the DAM it is linked from, else from storage. Throws
 * `FileNotFoundError` when the DAM no longer has it or its connector is not installed.
 */
export const openAssetFile = async (
  storage: FileStorage,
  workspaceId: string,
  asset: Pick<AssetRowDb, 'file_key'> & Partial<Pick<AssetRowDb, 'dam'>>
): Promise<ReadableStream<Uint8Array>> => {
  const link = asset.dam;
  if (!link) return storage.read(workspaceId, ASSET_SCOPE, asset.file_key);
  const dam = findDam(link.connector);
  if (dam === undefined || link.missing) {
    throw new FileNotFoundError(`${link.connector}:${link.external_id}`);
  }
  return dam.item.read(link.external_id, {
    config: dam.config,
    workspaceId,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS)
  });
};
