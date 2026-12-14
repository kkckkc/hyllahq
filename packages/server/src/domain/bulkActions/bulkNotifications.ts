import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { bulkLabelSchema, runLabel } from './bulkLabel';

const labelOf = (run: JobRunDb) =>
  bulkLabelSchema.safeParse(run.payload['labelParts']).data ?? runLabel(run, english);

const notify = async (
  db: DatabaseAdapter,
  run: JobRunDb,
  params: NotificationParams,
  dedupeKey: string
) => {
  if (run.workspace_id === null || run.created_by === null) return;
  await db.notifications.createNotification({
    id: randomUUID(),
    workspace_id: run.workspace_id,
    user_id: run.created_by,
    kind: 'bulk.finished',
    asset_id: null,
    change_request_id: null,
    view_id: null,
    job_run_id: run.id,
    ...notificationText(params, english),
    params,
    dedupe_key: dedupeKey,
    read_at: null,
    created_at: new Date()
  });
};

/** Tells the user who started the run what it did. Call in the transaction of its last chunk. */
export const notifyFinished = async (db: DatabaseAdapter, runId: string) => {
  const run = await db.jobs.getRun(runId);
  if (run === null) return;
  await notify(
    db,
    run,
    {
      type: 'bulk.finished',
      label: labelOf(run),
      changed: run.progress_changed,
      skipped: run.progress_unchanged,
      failed: run.progress_failed
    },
    `bulk.finished:${run.id}`
  );
};

/** Tells the user who started the run that it stopped for good. */
export const notifyFailed = (db: DatabaseAdapter, run: JobRunDb) =>
  notify(
    db,
    run,
    { type: 'bulk.stopped', label: labelOf(run) },
    // A resumed run that fails again is news again
    `bulk.failed:${run.id}:${run.attempt_count}`
  );
