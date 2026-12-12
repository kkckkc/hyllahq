import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import type { JobRunDb } from '../jobs/db/jobsDatabase';

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

const labelOf = (run: JobRunDb) => String(run.payload['label'] ?? 'Bulk action');

const notify = async (
  db: DatabaseAdapter,
  run: JobRunDb,
  title: string,
  body: string,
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
    title,
    body,
    dedupe_key: dedupeKey,
    read_at: null,
    created_at: new Date()
  });
};

/** Tells the user who started the run what it did. Call in the transaction of its last chunk. */
export const notifyFinished = async (db: DatabaseAdapter, runId: string) => {
  const run = await db.jobs.getRun(runId);
  if (run === null) return;
  const parts = [count(run.progress_changed, 'record changed', 'records changed')];
  if (run.progress_unchanged > 0) {
    parts.push(count(run.progress_unchanged, 'skipped', 'skipped'));
  }
  if (run.progress_failed > 0) parts.push(count(run.progress_failed, 'failed', 'failed'));
  await notify(
    db,
    run,
    `${labelOf(run)}: ${parts.join(', ')}`,
    'Review what was changed and skipped on the Jobs page.',
    `bulk.finished:${run.id}`
  );
};

/** Tells the user who started the run that it stopped for good. */
export const notifyFailed = (db: DatabaseAdapter, run: JobRunDb) =>
  notify(
    db,
    run,
    `${labelOf(run)} stopped before it finished`,
    'Resume it on the Jobs page to apply the rest.',
    // A resumed run that fails again is news again
    `bulk.failed:${run.id}:${run.attempt_count}`
  );
