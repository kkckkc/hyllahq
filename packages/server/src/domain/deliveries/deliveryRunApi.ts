import {
  DELIVERY_ALL_REJECTED_MESSAGE,
  type DeliveryRun
} from '@hyllahq/api-types/deliveriesContract';
import type { Access } from '@hyllahq/api-types/permissions';
import { canReadReleases } from '../releases/releaseAccess';
import { coversRun, requiredReach } from '../transfers/runAuthority';
import type { DeliveryRunDb, DeliveryTargetDb } from './db/deliveriesDatabase';

/** Whether the caller may read what a run rejected. */
export const canReadRejections = (access: Access, run: DeliveryRunDb) =>
  run.release_id !== null
    ? canReadReleases(access)
    : coversRun(access, requiredReach({ reach: run.validation_reach }), 'data.view');

const rejectedCount = (access: Access, run: DeliveryRunDb) => {
  if (run.finished_at === null || run.rejected_records === 0) return 0;
  return canReadRejections(access, run) ? run.rejected_records : null;
};

/** A run as the caller may see it. */
export const toApiRun = (
  access: Access,
  target: DeliveryTargetDb,
  run: DeliveryRunDb
): DeliveryRun => ({
  id: run.id,
  target_id: run.target_id,
  release_id: canReadReleases(access) ? run.release_id : null,
  // One that was skipped is stored as succeeded, with the reason
  status: run.status === 'succeeded' && run.reason !== null ? 'skipped' : run.status,
  reason: run.reason,
  trigger: run.trigger_kind,
  delist: run.delist,
  fast_path: run.fast_path,
  content: run.content,
  records: run.records,
  removed_records: run.removed_records,
  rejected_records: rejectedCount(access, run),
  bytes: run.bytes,
  assets_only: run.assets_only,
  assets_uploaded: run.assets_uploaded,
  assets_skipped: run.assets_skipped,
  assets_failed: run.assets_failed,
  assets_bytes: run.assets_bytes,
  file_id: run.file_id,
  written_path: run.written_path,
  // What the file holds is what the owner could see, so a download needs all of that
  can_download:
    run.file_id !== null &&
    (run.release_id !== null
      ? canReadReleases(access)
      : coversRun(access, requiredReach({ reach: target.reach }), 'data.view')),
  error:
    run.error === DELIVERY_ALL_REJECTED_MESSAGE && !canReadRejections(access, run)
      ? 'The delivery failed'
      : run.error,
  created_at: run.created_at.toISOString(),
  started_at: run.started_at?.toISOString() ?? null,
  finished_at: run.finished_at?.toISOString() ?? null
});
