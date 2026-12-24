import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import type { ReadinessDatabase, ReadinessSelector, ReadinessStatusRow } from './readinessDatabase';

export class PostgresReadinessDatabase extends PostgresDatabaseBase implements ReadinessDatabase {
  async replaceForRoot(workspaceId: string, rootId: string, rows: ReadinessStatusRow[]) {
    await this.sql`
      DELETE FROM readiness_status WHERE workspace_id = ${workspaceId} AND entity_id = ${rootId}
    `.catch(normalizePostgresError);
    for (const row of rows) {
      await this.sql`
        INSERT INTO readiness_status (workspace_id, entity_id, channel, locale, status)
        VALUES (${workspaceId}, ${rootId}, ${row.channel}, ${row.locale}, ${row.status})
      `.catch(normalizePostgresError);
    }
  }

  async listForRoot(workspaceId: string, rootId: string) {
    const rows = await this.sql<ReadinessStatusRow[]>`
      SELECT channel, locale, status FROM readiness_status
      WHERE workspace_id = ${workspaceId} AND entity_id = ${rootId} ORDER BY channel, locale
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async markStale(workspaceId: string, { entityIds }: ReadinessSelector, token: string, now: Date) {
    const roots =
      entityIds === undefined
        ? this.sql`SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND parent_id IS NULL`
        : this.sql`WITH RECURSIVE up(id, parent_id) AS (
              SELECT id, parent_id FROM entity
                WHERE workspace_id = ${workspaceId} AND id = ANY(${[...entityIds]})
              UNION SELECT p.id, p.parent_id FROM up JOIN entity p ON p.id = up.parent_id
                WHERE p.workspace_id = ${workspaceId})
            SELECT id FROM up WHERE parent_id IS NULL`;
    // In id order, so that two writers that mark the same records do not wait for each other
    await this.sql`
      INSERT INTO readiness_stale
        (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
      SELECT ${workspaceId}::text, r.id, ${token}::text, 0, ${entityIds === undefined ? 1 : 0}::int,
        ${now}::timestamptz
      FROM (${roots}) r ORDER BY r.id
      ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
        token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at,
        priority = LEAST(readiness_stale.priority, excluded.priority)
    `.catch(normalizePostgresError);
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const rows = await this.sql<StaleEntity[]>`
      UPDATE readiness_stale SET next_attempt_at = ${leaseUntil}, claim = ${claim}
      WHERE (workspace_id, entity_id) IN (
        SELECT workspace_id, entity_id FROM readiness_stale WHERE next_attempt_at <= ${now}
        ORDER BY priority, next_attempt_at, entity_id LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      RETURNING workspace_id, entity_id, token, claim, attempts
    `.catch(normalizePostgresError);
    return [...rows];
  }

  private held(stale: StaleEntity) {
    return this.sql`workspace_id = ${stale.workspace_id} AND entity_id = ${stale.entity_id}
      AND token = ${stale.token} AND claim = ${stale.claim}`;
  }

  async holdsStale(stale: StaleEntity) {
    const rows = await this.sql`
      SELECT 1 FROM readiness_stale WHERE ${this.held(stale)} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async clearStale(stale: StaleEntity) {
    await this.sql`
      DELETE FROM readiness_stale WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }

  async retryStale(stale: StaleEntity, at: Date) {
    await this.sql`
      UPDATE readiness_stale SET next_attempt_at = ${at}, attempts = ${stale.attempts}
      WHERE ${this.held(stale)}
    `.catch(normalizePostgresError);
  }
}
