import type { DatabaseAdapter } from '../../../db/database';
import { storeFile } from '../../transfers/transferSupport';
import type { DeliveryFile } from '../deliveryOutput';

/**
 * Keeps the file for download, as the file of the run. A run that is retried finds the file it
 * stored before instead of storing another.
 */
export const storeDeliveryFile = async (
  db: DatabaseAdapter,
  run: { workspaceId: string; runId: string; userId: string },
  file: DeliveryFile
): Promise<string> => {
  const existing = await db.jobFiles.getRunFile(run.runId, 'export');
  if (existing !== null) return existing.id;
  const stored = await db.core.transaction(tx =>
    storeFile(
      tx,
      { workspaceId: run.workspaceId, runId: run.runId, kind: 'export', name: file.name },
      file.contentType,
      file.bytes,
      run.userId
    )
  );
  return stored.id;
};
