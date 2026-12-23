import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  JobProgressUpdate,
  JobRecordErrorDb,
  JobRecordErrorInput,
  JobRunClaimInput,
  JobRunDb,
  JobRunDbCreate,
  JobRunFilter,
  JobRunSettlement,
  JobScheduleDb,
  JobServerDb,
  JobsDatabase
} from './jobsDatabase';

const toDate = (value: unknown) => (value == null ? null : new Date(value as string));
const toJson = (value: unknown) => (value == null ? null : JSON.stringify(value));

const mapServer = (row: Record<string, unknown>): JobServerDb => ({
  ...(row as JobServerDb),
  last_seen_at: new Date(row['last_seen_at'] as string)
});

const mapSchedule = (row: Record<string, unknown>): JobScheduleDb => ({
  ...(row as JobScheduleDb),
  payload: JSON.parse(row['payload'] as string),
  recurrence: JSON.parse(row['recurrence'] as string),
  enabled: row['enabled'] === 1,
  next_occurrence_at: new Date(row['next_occurrence_at'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapRun = (row: Record<string, unknown>): JobRunDb => ({
  ...(row as JobRunDb),
  payload: JSON.parse(row['payload'] as string),
  result: row['result'] == null ? null : JSON.parse(row['result'] as string),
  planned_at: new Date(row['planned_at'] as string),
  created_at: new Date(row['created_at'] as string),
  started_at: toDate(row['started_at']),
  completed_at: toDate(row['completed_at']),
  lease_expires_at: toDate(row['lease_expires_at']),
  checkpoint: row['checkpoint'] == null ? null : JSON.parse(row['checkpoint'] as string),
  cancel_requested_at: toDate(row['cancel_requested_at'])
});

const mapRecordError = (row: Record<string, unknown>): JobRecordErrorDb => ({
  ...(row as JobRecordErrorDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteJobsDatabase extends SqliteDatabaseBase implements JobsDatabase {
  async registerServer(server: JobServerDb) {
    this.run(
      `INSERT INTO job_server (id, name, instance_id, status, last_seen_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, instance_id = excluded.instance_id,
         status = excluded.status, last_seen_at = excluded.last_seen_at`,
      [server.id, server.name, server.instance_id, server.status, server.last_seen_at.toISOString()]
    );
  }

  async updateServerStatus(id: string, instanceId: string, status: string, at: Date) {
    const result = this.run(
      'UPDATE job_server SET status = ?, last_seen_at = ? WHERE id = ? AND instance_id = ?',
      [status, at.toISOString(), id, instanceId]
    );
    return result.changes === 1;
  }

  async listServers() {
    return this.all('SELECT * FROM job_server ORDER BY name, id', [], mapServer);
  }

  async createSchedule(schedule: JobScheduleDb) {
    const result = this.run(
      `INSERT INTO job_schedule (id, name, job_type, payload, priority, max_attempts, recurrence,
         enabled, next_occurrence_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (name) DO NOTHING`,
      [
        schedule.id,
        schedule.name,
        schedule.job_type,
        toJson(schedule.payload),
        schedule.priority,
        schedule.max_attempts,
        toJson(schedule.recurrence),
        schedule.enabled ? 1 : 0,
        schedule.next_occurrence_at.toISOString(),
        schedule.created_at.toISOString(),
        schedule.updated_at.toISOString()
      ]
    );
    return result.changes === 1;
  }

  async updateSchedule(schedule: JobScheduleDb) {
    this.run(
      `UPDATE job_schedule SET job_type = ?, payload = ?, priority = ?, max_attempts = ?,
         recurrence = ?,
         enabled = ?, next_occurrence_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        schedule.job_type,
        toJson(schedule.payload),
        schedule.priority,
        schedule.max_attempts,
        toJson(schedule.recurrence),
        schedule.enabled ? 1 : 0,
        schedule.next_occurrence_at.toISOString(),
        schedule.updated_at.toISOString(),
        schedule.id
      ]
    );
  }

  async deleteSchedule(id: string) {
    return this.run('DELETE FROM job_schedule WHERE id = ?', [id]).changes === 1;
  }

  async getSchedule(id: string) {
    return this.get('SELECT * FROM job_schedule WHERE id = ?', [id], mapSchedule);
  }

  async getScheduleByName(name: string) {
    return this.get('SELECT * FROM job_schedule WHERE name = ?', [name], mapSchedule);
  }

  async listSchedules() {
    return this.all('SELECT * FROM job_schedule ORDER BY name', [], mapSchedule);
  }

  async lockDueSchedules(now: Date) {
    // The transaction holds the write lock
    return this.all(
      `SELECT * FROM job_schedule WHERE enabled = 1 AND next_occurrence_at <= ?
       ORDER BY next_occurrence_at, name`,
      [now.toISOString()],
      mapSchedule
    );
  }

  async createRun(run: JobRunDbCreate) {
    const result = this.run(
      `INSERT INTO job_run (id, schedule_id, job_type, payload, priority, status, planned_at,
         created_at, attempt_count, max_attempts, dedupe_key, workspace_id, created_by)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, 0, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
      [
        run.id,
        run.schedule_id,
        run.job_type,
        toJson(run.payload),
        run.priority,
        run.planned_at.toISOString(),
        run.created_at.toISOString(),
        run.max_attempts,
        run.dedupe_key,
        run.workspace_id ?? null,
        run.created_by ?? null
      ]
    );
    return result.changes === 1;
  }

  async getRun(id: string) {
    return this.get('SELECT * FROM job_run WHERE id = ?', [id], mapRun);
  }

  async getRunForUpdate(id: string) {
    // The transaction already holds the write lock.
    return this.getRun(id);
  }

  async getRunByDedupeKey(jobType: string, dedupeKey: string) {
    return this.get(
      'SELECT * FROM job_run WHERE job_type = ? AND dedupe_key = ?',
      [jobType, dedupeKey],
      mapRun
    );
  }

  async getActiveScheduleRun(scheduleId: string) {
    return this.get(
      "SELECT * FROM job_run WHERE schedule_id = ? AND status IN ('queued', 'running')",
      [scheduleId],
      mapRun
    );
  }

  async listRuns({
    status,
    jobType,
    jobTypePrefixes,
    scheduleId,
    workspaceId,
    limit,
    offset
  }: JobRunFilter) {
    const filters = Object.entries({
      status,
      job_type: jobType,
      schedule_id: scheduleId,
      workspace_id: workspaceId
    }).filter(([, value]) => value !== undefined);
    const conditions = filters.map(([column]) => `${column} = ?`);
    const params: unknown[] = filters.map(([, value]) => value);
    if (jobTypePrefixes !== undefined) {
      conditions.push(
        `(${jobTypePrefixes.map(() => "job_type LIKE ? ESCAPE '\\'").join(' OR ') || 'FALSE'})`
      );
      params.push(...jobTypePrefixes.map(prefix => `${prefix.replace(/[\\%_]/g, '\\$&')}%`));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const { total } = this.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM job_run ${where}`,
      params
    )!;
    const items = this.all(
      `SELECT * FROM job_run ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
      [...params, limit, offset],
      mapRun
    );
    return { items, total };
  }

  async cancelQueuedRun(id: string, at: Date) {
    const result = this.run(
      `UPDATE job_run SET status = 'cancelled', completed_at = ?
       WHERE id = ? AND status = 'queued'`,
      [at.toISOString(), id]
    );
    return result.changes === 1;
  }

  async claimRun({ jobTypes, workerId, leaseToken, now, leaseExpiresAt }: JobRunClaimInput) {
    if (jobTypes.length === 0) return null;
    return this.get(
      `UPDATE job_run SET status = 'running', started_at = ?, attempt_count = attempt_count + 1,
         worker_id = ?, lease_token = ?, lease_expires_at = ?
       WHERE id = (
         SELECT id FROM job_run
         WHERE status = 'queued' AND planned_at <= ?
           AND job_type IN (${jobTypes.map(() => '?').join(', ')})
         ORDER BY priority, planned_at, created_at, id
         LIMIT 1
       )
       RETURNING *`,
      [
        now.toISOString(),
        workerId,
        leaseToken,
        leaseExpiresAt.toISOString(),
        now.toISOString(),
        ...jobTypes
      ],
      mapRun
    );
  }

  async extendLease(id: string, leaseToken: string, now: Date, expiresAt: Date) {
    const result = this.run(
      `UPDATE job_run SET lease_expires_at = ?
       WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?`,
      [expiresAt.toISOString(), id, leaseToken, now.toISOString()]
    );
    return result.changes === 1;
  }

  async settleRun(id: string, leaseToken: string, now: Date, settlement: JobRunSettlement) {
    const queued = settlement.status === 'queued';
    const result = this.run(
      `UPDATE job_run SET status = ?, planned_at = COALESCE(?, planned_at), completed_at = ?,
         started_at = CASE WHEN ? THEN NULL ELSE started_at END,
         worker_id = CASE WHEN ? THEN NULL ELSE worker_id END,
         attempt_count = attempt_count - ?, result = ?, error = ?,
         lease_token = NULL, lease_expires_at = NULL
       WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?`,
      [
        settlement.status,
        settlement.planned_at?.toISOString() ?? null,
        queued ? null : now.toISOString(),
        queued ? 1 : 0,
        queued ? 1 : 0,
        settlement.refundAttempt ? 1 : 0,
        toJson(settlement.result),
        settlement.error ?? null,
        id,
        leaseToken,
        now.toISOString()
      ]
    );
    return result.changes === 1;
  }

  async lockExpiredRuns(now: Date) {
    return this.all(
      "SELECT * FROM job_run WHERE status = 'running' AND lease_expires_at <= ?",
      [now.toISOString()],
      mapRun
    );
  }

  async releaseExpiredRun(id: string, now: Date, retryAt: Date | null, error: string) {
    this.run(
      `UPDATE job_run SET status = ?, planned_at = COALESCE(?, planned_at), completed_at = ?,
         error = ?, lease_token = NULL, lease_expires_at = NULL
       WHERE id = ? AND status = 'running' AND lease_expires_at <= ?`,
      [
        retryAt ? 'queued' : 'failed',
        retryAt?.toISOString() ?? null,
        retryAt ? null : now.toISOString(),
        error,
        id,
        now.toISOString()
      ]
    );
  }

  async saveProgress(
    id: string,
    leaseToken: string,
    now: Date,
    update: JobProgressUpdate,
    errors: JobRecordErrorInput[]
  ) {
    const result = this.run(
      `UPDATE job_run SET progress_done = progress_done + ?,
         progress_changed = progress_changed + ?, progress_failed = progress_failed + ?,
         progress_unchanged = progress_unchanged + ?, progress_proposed = progress_proposed + ?,
         progress_total = CASE WHEN ? THEN ? ELSE progress_total END, checkpoint = ?
       WHERE id = ? AND status = 'running' AND lease_token = ? AND lease_expires_at > ?`,
      [
        update.done,
        update.changed,
        update.failed,
        update.unchanged,
        update.proposed,
        update.total === undefined ? 0 : 1,
        update.total ?? null,
        toJson(update.checkpoint),
        id,
        leaseToken,
        now.toISOString()
      ]
    );
    if (result.changes !== 1) return false;
    if (errors.length === 0) return true;

    const { last } = this.get<{ last: number }>(
      'SELECT COALESCE(MAX(seq), 0) AS last FROM job_record_error WHERE run_id = ?',
      [id]
    )!;
    errors.forEach((error, index) => {
      this.run(
        `INSERT INTO job_record_error (run_id, seq, record_ref, record_key, entity_id, field, code,
           message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          last + index + 1,
          error.record_ref,
          error.record_key,
          error.entity_id,
          error.field,
          error.code,
          error.message,
          now.toISOString()
        ]
      );
    });
    return true;
  }

  async listRecordErrors(runId: string, afterSeq: number, limit: number) {
    return this.all(
      'SELECT * FROM job_record_error WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      [runId, afterSeq, limit],
      mapRecordError
    );
  }

  async requestCancel(id: string, at: Date) {
    if (await this.cancelQueuedRun(id, at)) return true;
    const result = this.run(
      `UPDATE job_run SET cancel_requested_at = COALESCE(cancel_requested_at, ?)
       WHERE id = ? AND status = 'running'`,
      [at.toISOString(), id]
    );
    return result.changes === 1;
  }

  async isCancelRequested(id: string) {
    const row = this.get<{ requested: number }>(
      'SELECT cancel_requested_at IS NOT NULL AS requested FROM job_run WHERE id = ?',
      [id]
    );
    return row?.requested === 1;
  }

  async resumeRun(id: string, now: Date) {
    const result = this.run(
      `UPDATE job_run SET status = 'queued', planned_at = ?, completed_at = NULL,
         started_at = NULL, worker_id = NULL, error = NULL, cancel_requested_at = NULL,
         max_attempts = attempt_count + 1
       WHERE id = ? AND status IN ('failed', 'cancelled')`,
      [now.toISOString(), id]
    );
    return result.changes === 1;
  }

  async deleteFinishedRunsBefore(before: Date) {
    return this.run(
      `DELETE FROM job_run
       WHERE status IN ('succeeded', 'failed', 'cancelled') AND completed_at < ?`,
      [before.toISOString()]
    ).changes;
  }
}
