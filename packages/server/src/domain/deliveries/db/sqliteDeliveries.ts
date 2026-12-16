import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { DeliveriesDatabase, DeliveryRunDb, DeliveryTargetDb } from './deliveriesDatabase';

const date = (value: unknown) => (value == null ? null : new Date(value as string));
const iso = (value: Date | null) => value?.toISOString() ?? null;
const json = (value: unknown) => (value == null ? null : JSON.stringify(value));
const parse = (value: unknown) => (value == null ? null : JSON.parse(value as string));

const mapTarget = (row: Record<string, unknown>): DeliveryTargetDb => ({
  ...(row as unknown as DeliveryTargetDb),
  config: parse(row['config']),
  validation_rules: parse(row['validation_rules']),
  output_template: parse(row['output_template']),
  enabled: row['enabled'] === 1,
  recurrence: parse(row['recurrence']),
  reach: parse(row['reach']),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapRun = (row: Record<string, unknown>): DeliveryRunDb => ({
  ...(row as unknown as DeliveryRunDb),
  validation_reach: parse(row['validation_reach']),
  delist: row['delist'] === 1,
  created_at: new Date(row['created_at'] as string),
  started_at: date(row['started_at']),
  finished_at: date(row['finished_at'])
});

export class SqliteDeliveriesDatabase extends SqliteDatabaseBase implements DeliveriesDatabase {
  async listTargets(workspaceId: string, channelCode: string) {
    return this.all(
      'SELECT * FROM delivery_target WHERE workspace_id = ? AND channel_code = ? ORDER BY name, id',
      [workspaceId, channelCode],
      mapTarget
    );
  }

  async getTarget(workspaceId: string, channelCode: string, id: string) {
    return this.get(
      'SELECT * FROM delivery_target WHERE workspace_id = ? AND channel_code = ? AND id = ?',
      [workspaceId, channelCode, id],
      mapTarget
    );
  }

  async getTargetById(id: string) {
    return this.get('SELECT * FROM delivery_target WHERE id = ?', [id], mapTarget);
  }

  async createTarget(target: DeliveryTargetDb) {
    this.run(
      `INSERT INTO delivery_target (id, workspace_id, channel_code, name, method, format, locale,
         config, secret_encrypted, enabled, recurrence, owner_user_id, reach, schedule_id,
         created_at, updated_at, validation_rules, output_template)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        target.id,
        target.workspace_id,
        target.channel_code,
        target.name,
        target.method,
        target.format,
        target.locale,
        json(target.config),
        target.secret_encrypted,
        target.enabled ? 1 : 0,
        json(target.recurrence),
        target.owner_user_id,
        json(target.reach),
        target.schedule_id,
        target.created_at.toISOString(),
        target.updated_at.toISOString(),
        json(target.validation_rules),
        json(target.output_template)
      ]
    );
  }

  async updateTarget(target: DeliveryTargetDb) {
    return (
      this.run(
        `UPDATE delivery_target SET name = ?, method = ?, format = ?, locale = ?, config = ?,
           secret_encrypted = ?, enabled = ?, recurrence = ?, owner_user_id = ?, reach = ?,
           schedule_id = ?, updated_at = ?, validation_rules = ?, output_template = ?
         WHERE workspace_id = ? AND channel_code = ? AND id = ?`,
        [
          target.name,
          target.method,
          target.format,
          target.locale,
          json(target.config),
          target.secret_encrypted,
          target.enabled ? 1 : 0,
          json(target.recurrence),
          target.owner_user_id,
          json(target.reach),
          target.schedule_id,
          target.updated_at.toISOString(),
          json(target.validation_rules),
          json(target.output_template),
          target.workspace_id,
          target.channel_code,
          target.id
        ]
      ).changes === 1
    );
  }

  async deleteTarget(workspaceId: string, channelCode: string, id: string) {
    return (
      this.run(
        'DELETE FROM delivery_target WHERE workspace_id = ? AND channel_code = ? AND id = ?',
        [workspaceId, channelCode, id]
      ).changes === 1
    );
  }

  async createRun(run: DeliveryRunDb) {
    this.run(
      `INSERT INTO delivery_run (id, target_id, release_id, job_run_id, trigger_kind, status, records, bytes,
         file_id, error, created_at, started_at, finished_at, rejected_records, validation_reach,
         delist)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.target_id,
        run.release_id,
        run.job_run_id,
        run.trigger_kind,
        run.status,
        run.records,
        run.bytes,
        run.file_id,
        run.error,
        run.created_at.toISOString(),
        iso(run.started_at),
        iso(run.finished_at),
        run.rejected_records,
        json(run.validation_reach),
        run.delist ? 1 : 0
      ]
    );
  }

  async getRun(targetId: string, id: string) {
    return this.get(
      'SELECT * FROM delivery_run WHERE target_id = ? AND id = ?',
      [targetId, id],
      mapRun
    );
  }

  async getRunByJobRun(jobRunId: string) {
    return this.get('SELECT * FROM delivery_run WHERE job_run_id = ?', [jobRunId], mapRun);
  }

  async updateRun(run: DeliveryRunDb) {
    this.run(
      `UPDATE delivery_run SET status = ?, records = ?, bytes = ?, file_id = ?, error = ?,
         started_at = ?, finished_at = ?, rejected_records = ?, validation_reach = ?
       WHERE id = ?`,
      [
        run.status,
        run.records,
        run.bytes,
        run.file_id,
        run.error,
        iso(run.started_at),
        iso(run.finished_at),
        run.rejected_records,
        json(run.validation_reach),
        run.id
      ]
    );
  }

  async replaceRejections(runId: string, rejections: readonly DeliveryRejection[]) {
    this.run('DELETE FROM delivery_rejection WHERE run_id = ?', [runId]);
    if (rejections.length > 0) {
      this.run(
        'INSERT INTO delivery_rejection (run_id, position, details) SELECT ?, key, value FROM json_each(?)',
        [runId, json(rejections)]
      );
    }
  }

  async listRejections(runId: string, limit: number, offset: number) {
    return this.all(
      'SELECT details FROM delivery_rejection WHERE run_id = ? ORDER BY position LIMIT ? OFFSET ?',
      [runId, limit, offset],
      row => parse(row['details']) as DeliveryRejection
    );
  }

  async listRuns(targetId: string, limit: number) {
    return this.all(
      `SELECT * FROM delivery_run WHERE target_id = ?
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      [targetId, limit],
      mapRun
    );
  }

  async latestRunByChannel(workspaceId: string) {
    return this.all(
      `SELECT * FROM (
         SELECT r.*, t.channel_code, t.name AS target_name,
                ROW_NUMBER() OVER (PARTITION BY t.channel_code
                                   ORDER BY r.finished_at DESC, r.rowid DESC) AS position
         FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
         WHERE t.workspace_id = ? AND r.finished_at IS NOT NULL
       ) WHERE position = 1 ORDER BY channel_code`,
      [workspaceId],
      row => {
        const { channel_code, target_name, position: _position, ...run } = row;
        return {
          channel_code: channel_code as string,
          target_name: target_name as string,
          run: mapRun(run)
        };
      }
    );
  }

  async hasActiveRun(targetId: string) {
    // A run whose job run was cancelled or lost stays unfinished, but is not active
    return (
      this.get(
        `SELECT 1 AS found FROM delivery_run r LEFT JOIN job_run j ON j.id = r.job_run_id
         WHERE r.target_id = ? AND r.status IN ('queued', 'running')
           AND (r.job_run_id IS NULL OR j.status IN ('queued', 'running'))
         LIMIT 1`,
        [targetId]
      ) !== null
    );
  }

  async deleteRunsBefore(before: Date) {
    return this.run(
      "DELETE FROM delivery_run WHERE created_at < ? AND status IN ('succeeded', 'failed')",
      [before.toISOString()]
    ).changes;
  }
}
