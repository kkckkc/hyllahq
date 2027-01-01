import type { DatabaseAdapter } from '../../db/database';
import type { FileStorage } from '../../storage/fileStorage';
import { createLogger } from '../../utils/logger';

const logger = createLogger('assets');

export type ReplacedFile = { asset_id: string; scope: string; file_key: string };

/** Removes files from storage; a failure is logged, as nothing refers to them by now. */
export const deleteStoredFiles = async (
  storage: FileStorage,
  workspaceId: string,
  files: readonly Pick<ReplacedFile, 'scope' | 'file_key'>[]
) => {
  for (const { scope, file_key } of files) {
    try {
      await storage.delete(workspaceId, scope, file_key);
    } catch (error) {
      logger.error(`Could not remove ${scope} file ${file_key}`, error);
    }
  }
};

/**
 * Lets go of files that assets no longer have. Where targets are uploaded files they stay in storage
 * until no release or rollback can send them; `purge-retired-renditions` removes them then.
 */
export const letGoOfFiles = async (
  db: DatabaseAdapter,
  storage: FileStorage,
  workspaceId: string,
  files: readonly ReplacedFile[]
) => {
  if (files.length === 0) return;
  const keeps = await db.deliveries.uploadsAssets(workspaceId);
  for (const { asset_id, scope, file_key } of files) {
    try {
      if (keeps) {
        await db.core.transaction(tx =>
          tx.assetDelivery.retireFile({
            workspace_id: workspaceId,
            asset_id,
            scope,
            file_key,
            retired_at: new Date()
          })
        );
        continue;
      }
    } catch (error) {
      // The asset was deleted meanwhile
      logger.warn(`Could not keep ${scope} file ${file_key}: ${(error as Error).message}`);
    }
    await deleteStoredFiles(storage, workspaceId, [{ scope, file_key }]);
  }
};
