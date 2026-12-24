import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

export class PostgresJobsDatabase extends PostgresDatabaseBase implements JobsDatabase {
  private json(value: unknown) {
    return this.sql.json(value as postgres.JSONValue);
  }

  async registerServer(server: JobServerDb) {
    await this.sql`
      INSERT INTO job_server ${this.sql(server)}
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, instance_id = EXCLUDED.instance_id,
        status = EXCLUDED.status, last_seen_at = EXCLUDED.last_seen_at
    `.catch(normalizePostgresError);
  }

  async updateServerStatus(id: string, instanceId: string, status: string, at: Date) {
    const result = await this.sql`
      UPDATE job_server SET status = ${status}, last_seen_at = ${at}
      WHERE id = ${id} AND instance_id = ${instanceId}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listServers() {
    return await this.sql<JobServerDb[]>`
      SELECT * FROM job_server ORDER BY name, id
    `.catch(normalizePostgresError);
  }

  async createSchedule(schedule: JobScheduleDb) {
    const result = await this.sql`
      INSERT INTO job_schedule (id, name, job_type, payload, priority, max_attempts, recurrence,
        enabled, next_occurrence_at, created_at, updated_at)
      VALUES (${schedule.id}, ${schedule.name}, ${schedule.job_type},
        ${this.json(schedule.payload)}, ${schedule.priority}, ${schedule.max_attempts},
        ${this.json(schedule.recurrence)},
        ${schedule.enabled}, ${schedule.next_occurrence_at}, ${schedule.created_at},
        ${schedule.updated_at})
      ON CONFLICT (name) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async updateSchedule(schedule: JobScheduleDb) {
    await this.sql`
      UPDATE job_schedule SET job_type = ${schedule.job_type},
        payload = ${this.json(schedule.payload)}, priority = ${schedule.priority},
        max_attempts = ${schedule.max_attempts},
        recurrence = ${this.json(schedule.recurrence)}, enabled = ${schedule.enabled},
        next_occurrence_at = ${schedule.next_occurrence_at}, updated_at = ${schedule.updated_at}
      WHERE id = ${schedule.id}
    `.catch(normalizePostgresError);
  }

  async deleteSchedule(id: string) {
    const result = await this.sql`
      DELETE FROM job_schedule WHERE id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getSchedule(id: string) {
    const rows = await this.sql<JobScheduleDb[]>`
      SELECT * FROM job_schedule WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getScheduleByName(name: string) {
    const rows = await this.sql<JobScheduleDb[]>`
      SELECT * FROM job_schedule WHERE name = ${name}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listSchedules() {
    return await this.sql<JobScheduleDb[]>`
      SELECT * FROM job_schedule ORDER BY name
    `.catch(normalizePostgresError);
  }

  async lockDueSchedules(now: Date) {
    return await this.sql<JobScheduleDb[]>`
      SELECT * FROM job_schedule WHERE enabled AND next_occurrence_at <= ${now}
      ORDER BY next_occurrence_at, name
      FOR UPDATE SKIP LOCKED
    `.catch(normalizePostgresError);
  }

  async createRun(run: JobRunDbCreate) {
    const result = await this.sql`
      INSERT INTO job_run (id, schedule_id, job_type, payload, priority, status, planned_at,
        created_at, attempt_count, max_attempts, dedupe_key, workspace_id, created_by)
      VALUES (${run.id}, ${run.schedule_id}, ${run.job_type}, ${this.json(run.payload)},
        ${run.priority}, 'queued', ${run.planned_at}, ${run.created_at}, 0, ${run.max_attempts},
        ${run.dedupe_key}, ${run.workspace_id ?? null}, ${run.created_by ?? null})
      ON CONFLICT DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getRun(id: string) {
    const rows = await this.sql<JobRunDb[]>`
      SELECT * FROM job_run WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunForUpdate(id: string) {
    const rows = await this.sql<JobRunDb[]>`
      SELECT * FROM job_run WHERE id = ${id} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunByDedupeKey(jobType: string, dedupeKey: string) {
    const rows = await this.sql<JobRunDb[]>`
      SELECT * FROM job_run WHERE job_type = ${jobType} AND dedupe_key = ${dedupeKey}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getActiveScheduleRun(scheduleId: string) {
    const rows = await this.sql<JobRunDb[]>`
      SELECT * FROM job_run
      WHERE schedule_id = ${scheduleId} AND status IN ('queued', 'running')
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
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
    const patterns = jobTypePrefixes?.map(prefix => `${prefix.replace(/[\\%_]/g, '\\$&')}%`);
    const where = this.sql`
      WHERE TRUE
      ${status === undefined ? this.sql`` : this.sql`AND status = ${status}`}
      ${jobType === undefined ? this.sql`` : this.sql`AND job_type = ${jobType}`}
      ${scheduleId === undefined ? this.sql`` : this.sql`AND schedule_id = ${scheduleId}`}
      ${workspaceId === undefined ? this.sql`` : this.sql`AND workspace_id = ${workspaceId}`}
      ${patterns === undefined ? this.sql`` : this.sql`AND job_type LIKE ANY (${patterns}::text[])`}
    `;
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM job_run ${where}
    `.catch(normalizePostgresError);
    const items = await this.sql<JobRunDb[]>`
      SELECT * FROM job_run ${where}
      ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]!.total };
  }

  async cancelQueuedRun(id: string, at: Date) {
    const result = await this.sql`
      UPDATE job_run SET status = 'cancelled', completed_at = ${at}
      WHERE id = ${id} AND status = 'queued'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async claimRun({ jobTypes, workerId, leaseToken, now, leaseExpiresAt }: JobRunClaimInput) {
    if (jobTypes.length === 0) return null;
    const rows = await this.sql<JobRunDb[]>`
      UPDATE job_run SET status = 'running', started_at = ${now},
        attempt_count = attempt_count + 1, worker_id = ${workerId},
        lease_token = ${leaseToken}, lease_expires_at = ${leaseExpiresAt}
      WHERE id = (
        SELECT id FROM job_run
        WHERE status = 'queued' AND planned_at <= ${now} AND job_type IN ${this.sql(jobTypes)}
        ORDER BY priority, planned_at, created_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING *
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async extendLease(id: string, leaseToken: string, now: Date, expiresAt: Date) {
    const result = await this.sql`
      UPDATE job_run SET lease_expires_at = ${expiresAt}
      WHERE id = ${id} AND status = 'running' AND lease_token = ${leaseToken}
        AND lease_expires_at > ${now}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async settleRun(id: string, leaseToken: string, now: Date, settlement: JobRunSettlement) {
    const queued = settlement.status === 'queued';
    const result = await this.sql`
      UPDATE job_run SET status = ${settlement.status},
        planned_at = COALESCE(${settlement.planned_at ?? null}, planned_at),
        completed_at = ${queued ? null : now},
        started_at = CASE WHEN ${queued} THEN NULL ELSE started_at END,
        worker_id = CASE WHEN ${queued} THEN NULL ELSE worker_id END,
        attempt_count = attempt_count - ${settlement.refundAttempt ? 1 : 0},
        result = ${settlement.result == null ? null : this.json(settlement.result)},
        error = ${settlement.error ?? null}, lease_token = NULL, lease_expires_at = NULL
      WHERE id = ${id} AND status = 'running' AND lease_token = ${leaseToken}
        AND lease_expires_at > ${now}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async lockExpiredRuns(now: Date) {
    return await this.sql<JobRunDb[]>`
      SELECT * FROM job_run WHERE status = 'running' AND lease_expires_at <= ${now}
      FOR UPDATE SKIP LOCKED
    `.catch(normalizePostgresError);
  }

  async releaseExpiredRun(id: string, now: Date, retryAt: Date | null, error: string) {
    await this.sql`
      UPDATE job_run SET status = ${retryAt ? 'queued' : 'failed'},
        planned_at = COALESCE(${retryAt}, planned_at), completed_at = ${retryAt ? null : now},
        error = ${error}, lease_token = NULL, lease_expires_at = NULL
      WHERE id = ${id} AND status = 'running' AND lease_expires_at <= ${now}
    `.catch(normalizePostgresError);
  }

  async saveProgress(
    id: string,
    leaseToken: string,
    now: Date,
    update: JobProgressUpdate,
    errors: JobRecordErrorInput[]
  ) {
    const result = await this.sql`
      UPDATE job_run SET progress_done = progress_done + ${update.done},
        progress_changed = progress_changed + ${update.changed},
        progress_failed = progress_failed + ${update.failed},
        progress_unchanged = progress_unchanged + ${update.unchanged},
        progress_proposed = progress_proposed + ${update.proposed},
        progress_total = CASE WHEN ${update.total !== undefined} THEN ${update.total ?? null}::int
          ELSE progress_total END,
        checkpoint = ${update.checkpoint == null ? null : this.json(update.checkpoint)}
      WHERE id = ${id} AND status = 'running' AND lease_token = ${leaseToken}
        AND lease_expires_at > ${now}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    if (errors.length === 0) return true;

    const counts = await this.sql<{ last: number }[]>`
      SELECT COALESCE(MAX(seq), 0)::int AS last FROM job_record_error WHERE run_id = ${id}
    `.catch(normalizePostgresError);
    const last = counts[0]!.last;
    const rows = errors.map((error, index) => ({
      run_id: id,
      seq: last + index + 1,
      record_ref: error.record_ref,
      record_key: error.record_key,
      entity_id: error.entity_id,
      field: error.field,
      code: error.code,
      message: error.message,
      created_at: now
    }));
    await this.sql`INSERT INTO job_record_error ${this.sql(rows)}`.catch(normalizePostgresError);
    return true;
  }

  async listRecordErrors(runId: string, afterSeq: number, limit: number) {
    return [
      ...(await this.sql<JobRecordErrorDb[]>`
        SELECT * FROM job_record_error WHERE run_id = ${runId} AND seq > ${afterSeq}
        ORDER BY seq LIMIT ${limit}
      `.catch(normalizePostgresError))
    ];
  }

  async requestCancel(id: string, at: Date) {
    if (await this.cancelQueuedRun(id, at)) return true;
    const result = await this.sql`
      UPDATE job_run SET cancel_requested_at = COALESCE(cancel_requested_at, ${at})
      WHERE id = ${id} AND status = 'running'
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async isCancelRequested(id: string) {
    const rows = await this.sql<{ requested: boolean }[]>`
      SELECT cancel_requested_at IS NOT NULL AS requested FROM job_run WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0]?.requested === true;
  }

  async resumeRun(id: string, now: Date) {
    const result = await this.sql`
      UPDATE job_run SET status = 'queued', planned_at = ${now}, completed_at = NULL,
        started_at = NULL, worker_id = NULL, error = NULL, cancel_requested_at = NULL,
        max_attempts = attempt_count + 1
      WHERE id = ${id} AND status IN ('failed', 'cancelled')
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteFinishedRunsBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM job_run
      WHERE status IN ('succeeded', 'failed', 'cancelled') AND completed_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }
}
