import type { DatabaseAdapter } from '../../../db/database';
import { storeFile } from '../../transfers/transferSupport';
import type { DeliveryFile } from '../deliveryOutput';

/**
 * Keeps the file for download. Call in the transaction that finishes the delivery run.
 */
export const storeDeliveryFile = async (
  db: DatabaseAdapter,
  run: { workspaceId: string; runId: string; userId: string },
  file: DeliveryFile
): Promise<string> => {
  const stored = await storeFile(
    db,
    { workspaceId: run.workspaceId, runId: run.runId, kind: 'export', name: file.name },
    file.contentType,
    file.bytes,
    run.userId
  );
  return stored.id;
};
