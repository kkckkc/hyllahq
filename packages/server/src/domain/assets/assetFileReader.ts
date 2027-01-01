import type { AssetProblem } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { FileNotFoundError, type FileStorage } from '../../storage/fileStorage';
import { openAssetFile } from './assetOriginal';
import { ASSET_SCOPE } from './assetService';
import type { DamAccess } from './damService';
import type { SentFile } from './sentFiles';

/** The file of an asset cannot be read as it was. */
export class AssetFileError extends Error {
  constructor(
    readonly problem: Exclude<AssetProblem, 'refused'>,
    message: string
  ) {
    super(message);
    this.name = 'AssetFileError';
  }
}

export type AssetFileReader = (
  workspaceId: string,
  file: Pick<SentFile, 'scope' | 'key'> & { asset_id: string }
) => Promise<ReadableStream<Uint8Array>>;

/**
 * Opens files of assets as they were when a row was made, from storage or, for the original of an
 * asset linked from a DAM, from there. The DAM has only the latest one.
 */
export const createAssetFileReader =
  (db: DatabaseAdapter, storage: FileStorage, dam: DamAccess): AssetFileReader =>
  async (workspaceId, { scope, key, asset_id }) => {
    const asset = scope === ASSET_SCOPE ? await db.assets.getAsset(workspaceId, asset_id) : null;
    const linked = asset?.dam != null;
    if (linked && asset.file_key !== key) {
      throw new AssetFileError('changed', 'The DAM has another file by now');
    }
    try {
      return linked
        ? await openAssetFile(storage, workspaceId, asset, dam)
        : await storage.read(workspaceId, scope, key);
    } catch (error) {
      throw new AssetFileError(
        error instanceof FileNotFoundError ? 'missing' : 'unreadable',
        (error as Error).message
      );
    }
  };
