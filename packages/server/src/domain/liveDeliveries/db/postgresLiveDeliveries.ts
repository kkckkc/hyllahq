import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { DeliveryRunDb, DeliveryTargetDb } from '../../deliveries/db/deliveriesDatabase';
import type { LiveDeliveriesDatabase, LiveDeliveryDb, LiveRunDb } from './liveDeliveriesDatabase';

type DeliveryRow = Omit<LiveDeliveryDb, 'selection'> & { selection: string | null };

const mapDelivery = (row: DeliveryRow): LiveDeliveryDb => ({
  ...row,
  selection: JSON.parse(row.selection ?? 'null')
});

const json = (value: unknown) => (value === null ? null : JSON.stringify(value));

export class PostgresLiveDeliveriesDatabase
  extends PostgresDatabaseBase
  implements LiveDeliveriesDatabase
{
  async listDeliveries(workspaceId: string, channelCode?: string) {
    const reaching =
      channelCode === undefined
        ? this.sql``
        : this.sql`AND id IN (SELECT m.live_delivery_id FROM live_delivery_target m
            JOIN delivery_target t ON t.id = m.target_id WHERE t.channel_code = ${channelCode})`;
    const rows = await this.sql<DeliveryRow[]>`
      SELECT * FROM live_delivery WHERE workspace_id = ${workspaceId} ${reaching} ORDER BY name, id
    `.catch(normalizePostgresError);
    return rows.map(mapDelivery);
  }

  private async delivery(id: string, lock: boolean) {
    const rows = await this.sql<DeliveryRow[]>`
      SELECT * FROM live_delivery WHERE id = ${id} ${lock ? this.sql`FOR UPDATE` : this.sql``}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapDelivery(rows[0]);
  }

  async getDelivery(id: string) {
    return this.delivery(id, false);
  }

  async getDeliveryForUpdate(id: string) {
    return this.delivery(id, true);
  }

  async getDeliveryOfTarget(targetId: string) {
    const rows = await this.sql<DeliveryRow[]>`
      SELECT d.* FROM live_delivery d JOIN live_delivery_target m ON m.live_delivery_id = d.id
      WHERE m.target_id = ${targetId}
    `.catch(normalizePostgresError);
    return rows[0] === undefined ? null : mapDelivery(rows[0]);
  }

  async createDelivery(delivery: LiveDeliveryDb) {
    await this.sql`
      INSERT INTO live_delivery ${this.sql({ ...delivery, selection: json(delivery.selection) })}
    `.catch(normalizePostgresError);
  }

  async updateDelivery(delivery: LiveDeliveryDb) {
    await this.sql`
      UPDATE live_delivery SET name = ${delivery.name}, selection = ${json(delivery.selection)},
        when_unmatched = ${delivery.when_unmatched}, run_unchanged = ${delivery.run_unchanged},
        owner_id = ${delivery.owner_id}, pause_reason = ${delivery.pause_reason},
        updated_at = ${delivery.updated_at}
      WHERE id = ${delivery.id}
    `.catch(normalizePostgresError);
  }

  async deleteDelivery(id: string) {
    await this.sql`DELETE FROM live_delivery WHERE id = ${id}`.catch(normalizePostgresError);
  }

  async listTargets(id: string) {
    const rows = await this.sql<DeliveryTargetDb[]>`
      SELECT t.* FROM delivery_target t JOIN live_delivery_target m ON m.target_id = t.id
      WHERE m.live_delivery_id = ${id} ORDER BY t.channel_code, t.name, t.id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async setTargets(id: string, targetIds: readonly string[]) {
    await this.sql`DELETE FROM live_delivery_target WHERE live_delivery_id = ${id}`.catch(
      normalizePostgresError
    );
    await this.sql`
      INSERT INTO live_delivery_target (target_id, live_delivery_id)
      SELECT target_id, ${id} FROM unnest(${[...targetIds]}::text[]) AS chosen (target_id)
    `.catch(normalizePostgresError);
  }

  async createRun(run: LiveRunDb) {
    const result = await this.sql`
      INSERT INTO live_delivery_run ${this.sql(run)} ON CONFLICT (job_run_id) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async getRunByJob(jobRunId: string) {
    const rows = await this.sql<LiveRunDb[]>`
      SELECT * FROM live_delivery_run WHERE job_run_id = ${jobRunId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getRunForUpdate(id: string) {
    const rows = await this.sql<LiveRunDb[]>`
      SELECT * FROM live_delivery_run WHERE id = ${id} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async updateRun(run: LiveRunDb) {
    await this.sql`
      UPDATE live_delivery_run SET status = ${run.status}, reason = ${run.reason},
        outcome = ${run.outcome}, finished_at = ${run.finished_at}
      WHERE id = ${run.id}
    `.catch(normalizePostgresError);
  }

  async unfinishedRuns(id: string) {
    const rows = await this.sql<LiveRunDb[]>`
      SELECT * FROM live_delivery_run WHERE live_delivery_id = ${id} AND finished_at IS NULL
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async previousRun(run: LiveRunDb) {
    const rows = await this.sql<LiveRunDb[]>`
      SELECT * FROM live_delivery_run
      WHERE live_delivery_id = ${run.live_delivery_id} AND finished_at IS NOT NULL
        AND id <> ${run.id} AND created_at <= ${run.created_at}
      ORDER BY created_at DESC, id DESC LIMIT 1
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listRuns(id: string, limit: number, offset: number) {
    const items = await this.sql<LiveRunDb[]>`
      SELECT * FROM live_delivery_run WHERE live_delivery_id = ${id}
      ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    const [count] = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM live_delivery_run WHERE live_delivery_id = ${id}
    `.catch(normalizePostgresError);
    return { items: [...items], total: count?.total ?? 0 };
  }

  async targetRuns(runIds: readonly string[]) {
    const rows = await this.sql<
      (DeliveryRunDb & { target_channel: string; target_name: string })[]
    >`
      SELECT r.*, t.channel_code AS target_channel, t.name AS target_name
      FROM delivery_run r JOIN delivery_target t ON t.id = r.target_id
      WHERE r.live_run_id = ANY(${[...runIds]}::text[])
      ORDER BY t.channel_code, t.name, r.id
    `.catch(normalizePostgresError);
    return rows.map(({ target_channel, target_name, ...run }) => ({
      channel_code: target_channel,
      target_name,
      run
    }));
  }

  async deleteRunsBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM live_delivery_run WHERE created_at < ${before} AND id NOT IN (
        SELECT n.id FROM live_delivery_run n
        WHERE n.live_delivery_id = live_delivery_run.live_delivery_id
        ORDER BY n.created_at DESC, n.id DESC LIMIT 1)
    `.catch(normalizePostgresError);
    return result.count;
  }
}
