import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { ASSET_SCOPE } from './assetService';
import { connectedDam, DamNotFound, type DamAccess } from './damService';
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
  asset: Pick<AssetRowDb, 'file_key'> & Partial<Pick<AssetRowDb, 'dam'>>,
  access: DamAccess = { maxFileBytes: Number.MAX_SAFE_INTEGER }
): Promise<ReadableStream<Uint8Array>> => {
  const link = asset.dam;
  if (!link) return storage.read(workspaceId, ASSET_SCOPE, asset.file_key);
  if (link.missing) throw new FileNotFoundError(`${link.connector}:${link.external_id}`);
  let connected: Awaited<ReturnType<typeof connectedDam>>;
  try {
    connected = await connectedDam(access, link.connector, workspaceId);
  } catch (error) {
    if (error instanceof DamNotFound) {
      throw new FileNotFoundError(`${link.connector}:${link.external_id}`);
    }
    throw error;
  }
  return connected.dam.read(link.external_id, connected.context(READ_TIMEOUT_MS));
};
