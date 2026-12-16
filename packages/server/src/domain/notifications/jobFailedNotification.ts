import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { BULK_APPLY_JOB_TYPE, BULK_UNDO_JOB_TYPE } from '@hyllahq/api-types/bulkActionsContract';
import { bulkLabelSchema, runLabel } from '../bulkActions/bulkLabel';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { type NotificationParams, notificationText } from './notificationParams';
import { notify } from './notify';

/** Tells whoever started a run that it failed for good. Runs that no one started tell no one. */
export const notifyJobFailed = async (db: DatabaseAdapter, run: JobRunDb) => {
  if (run.workspace_id === null || run.created_by === null) return;
  const bulk = run.job_type === BULK_APPLY_JOB_TYPE || run.job_type === BULK_UNDO_JOB_TYPE;
  const params: NotificationParams = bulk
    ? {
        type: 'bulk.stopped',
        label: bulkLabelSchema.safeParse(run.payload['labelParts']).data ?? runLabel(run, english)
      }
    : { type: 'job.failed', job: run.job_type };
  await notify(db, {
    id: randomUUID(),
    workspace_id: run.workspace_id,
    user_id: run.created_by,
    kind: 'job.failed',
    asset_id: null,
    change_request_id: null,
    view_id: null,
    job_run_id: run.id,
    ...notificationText(params, english),
    params,
    // A resumed run that fails again is news again
    dedupe_key: `job.failed:${run.id}:${run.attempt_count}`,
    read_at: null,
    created_at: new Date()
  });
};
