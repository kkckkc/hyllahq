import { randomUUID } from 'node:crypto';
import type { DeliveryRunDb } from './db/deliveriesDatabase';

/** A run of a target that has not started, with what is particular about it. */
export const newDeliveryRun = (
  given: Pick<DeliveryRunDb, 'target_id' | 'job_run_id' | 'trigger_kind'> & Partial<DeliveryRunDb>
): DeliveryRunDb => ({
  id: randomUUID(),
  release_id: null,
  delist: false,
  fast_path: false,
  assets_only: false,
  assets_uploaded: 0,
  assets_bytes: 0,
  assets_skipped: 0,
  assets_failed: 0,
  history_sequence: null,
  status: 'queued',
  reason: null,
  live_run_id: null,
  content_hash: null,
  content: null,
  records: 0,
  removed_records: 0,
  rejected_records: 0,
  validation_reach: null,
  bytes: 0,
  file_id: null,
  written_path: null,
  error: null,
  created_at: new Date(),
  started_at: null,
  finished_at: null,
  ...given
});
