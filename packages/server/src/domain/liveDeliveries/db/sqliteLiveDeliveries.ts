import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import { mapRun, mapTarget } from '../../deliveries/db/sqliteDeliveries';
import type { LiveDeliveriesDatabase, LiveDeliveryDb, LiveRunDb } from './liveDeliveriesDatabase';

const mapDelivery = (row: Record<string, unknown>): LiveDeliveryDb => ({
  ...(row as unknown as LiveDeliveryDb),
  selection: JSON.parse((row['selection'] as string | null) ?? 'null'),
  run_unchanged: row['run_unchanged'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapLiveRun = (row: Record<string, unknown>): LiveRunDb => ({
  ...(row as unknown as LiveRunDb),
  created_at: new Date(row['created_at'] as string),
  finished_at: row['finished_at'] === null ? null : new Date(row['finished_at'] as string)
});

const json = (value: unknown) => (value === null ? null : JSON.stringify(value));

export class SqliteLiveDeliveriesDatabase
  extends SqliteDatabaseBase
  implements LiveDeliveriesDatabase
{
  async listDeliveries(workspaceId: string, channelCode?: string) {
    const reaching = `AND id IN (SELECT m.live_delivery_id FROM live_delivery_target m
      JOIN delivery_target t ON t.id = m.target_id WHERE t.channel_code = ?)`;
    return this.all(
      `SELECT * FROM live_delivery WHERE workspace_id = ?
         ${channelCode === undefined ? '' : reaching} ORDER BY name, id`,
      channelCode === undefined ? [workspaceId] : [workspaceId, channelCode],
      mapDelivery
    );
  }

  async getDelivery(id: string) {
    return this.get('SELECT * FROM live_delivery WHERE id = ?', [id], mapDelivery);
  }

  // A transaction has the only connection that writes, so there is nothing to lock
  async getDeliveryForUpdate(id: string) {
    return this.getDelivery(id);
  }

  async getDeliveryOfTarget(targetId: string) {
    return this.get(
      `SELECT d.* FROM live_delivery d JOIN live_delivery_target m ON m.live_delivery_id = d.id
       WHERE m.target_id = ?`,
      [targetId],
      mapDelivery
    );
  }

  async createDelivery(delivery: LiveDeliveryDb) {
    this.run(
      `INSERT INTO live_delivery (id, workspace_id, name, selection, when_unmatched, run_unchanged,
         owner_id, pause_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        delivery.id,
        delivery.workspace_id,
        delivery.name,
        json(delivery.selection),
        delivery.when_unmatched,
        delivery.run_unchanged ? 1 : 0,
        delivery.owner_id,
        delivery.pause_reason,
        delivery.created_at.toISOString(),
        delivery.updated_at.toISOString()
      ]
    );
  }

  async updateDelivery(delivery: LiveDeliveryDb) {
    this.run(
      `UPDATE live_delivery SET name = ?, selection = ?, when_unmatched = ?, run_unchanged = ?,
         owner_id = ?, pause_reason = ?, updated_at = ? WHERE id = ?`,
      [
        delivery.name,
        json(delivery.selection),
        delivery.when_unmatched,
        delivery.run_unchanged ? 1 : 0,
        delivery.owner_id,
        delivery.pause_reason,
        delivery.updated_at.toISOString(),
        delivery.id
      ]
    );
  }

  async deleteDelivery(id: string) {
    this.run('DELETE FROM live_delivery WHERE id = ?', [id]);
  }

  async listTargets(id: string) {
    return this.all(
      `SELECT t.* FROM delivery_target t JOIN live_delivery_target m ON m.target_id = t.id
       WHERE m.live_delivery_id = ? ORDER BY t.channel_code, t.name, t.id`,
      [id],
      mapTarget
    );
  }

  async setTargets(id: string, targetIds: readonly string[]) {
    this.run('DELETE FROM live_delivery_target WHERE live_delivery_id = ?', [id]);
    for (const targetId of targetIds) {
      this.run('INSERT INTO live_delivery_target (target_id, live_delivery_id) VALUES (?, ?)', [
        targetId,
        id
      ]);
    }
  }

  async createRun(run: LiveRunDb) {
    return (
      this.run(
        `INSERT INTO live_delivery_run (id, live_delivery_id, job_run_id, status, reason, outcome,
           created_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (job_run_id) DO NOTHING`,
        [
          run.id,
          run.live_delivery_id,
          run.job_run_id,
          run.status,
          run.reason,
          run.outcome,
          run.created_at.toISOString(),
          run.finished_at?.toISOString() ?? null
        ]
      ).changes === 1
    );
  }

  async getRunByJob(jobRunId: string) {
    return this.get('SELECT * FROM live_delivery_run WHERE job_run_id = ?', [jobRunId], mapLiveRun);
  }

  async getRunForUpdate(id: string) {
    return this.get('SELECT * FROM live_delivery_run WHERE id = ?', [id], mapLiveRun);
  }

  async updateRun(run: LiveRunDb) {
    this.run(
      `UPDATE live_delivery_run SET status = ?, reason = ?, outcome = ?, finished_at = ?
       WHERE id = ?`,
      [run.status, run.reason, run.outcome, run.finished_at?.toISOString() ?? null, run.id]
    );
  }

  async unfinishedRuns(id: string) {
    return this.all(
      `SELECT * FROM live_delivery_run WHERE live_delivery_id = ? AND finished_at IS NULL
       ORDER BY created_at, id`,
      [id],
      mapLiveRun
    );
  }

  async previousRun(run: LiveRunDb) {
    return this.get(
      `SELECT * FROM live_delivery_run WHERE live_delivery_id = ? AND finished_at IS NOT NULL
         AND id <> ? AND created_at <= ?
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [run.live_delivery_id, run.id, run.created_at.toISOString()],
      mapLiveRun
    );
  }

  async listRuns(id: string, limit: number, offset: number) {
    const items = this.all(
      `SELECT * FROM live_delivery_run WHERE live_delivery_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [id, limit, offset],
      mapLiveRun
    );
    const count = this.get<{ total: number }>(
      'SELECT COUNT(*) AS total FROM live_delivery_run WHERE live_delivery_id = ?',
      [id]
    );
    return { items, total: count?.total ?? 0 };
  }

  async targetRuns(runIds: readonly string[]) {
    return this.all(
      `SELECT r.*, t.channel_code AS target_channel, t.name AS target_name
       FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
       WHERE r.live_run_id IN (SELECT value FROM json_each(?))
       ORDER BY t.channel_code, t.name, r.id`,
      [JSON.stringify(runIds)],
      ({ target_channel, target_name, ...row }) => ({
        channel_code: target_channel as string,
        target_name: target_name as string,
        run: mapRun(row)
      })
    );
  }

  async deleteRunsBefore(before: Date) {
    return this.run(
      `DELETE FROM live_delivery_run WHERE created_at < ? AND id NOT IN (
         SELECT n.id FROM live_delivery_run n
         WHERE n.live_delivery_id = live_delivery_run.live_delivery_id
         ORDER BY n.created_at DESC, n.id DESC LIMIT 1)`,
      [before.toISOString()]
    ).changes;
  }
}
