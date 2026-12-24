import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { StaleEntity } from '../../../utils/staleEvaluator';
import type { ReadinessDatabase, ReadinessSelector, ReadinessStatusRow } from './readinessDatabase';

const HELD = 'workspace_id = ? AND entity_id = ? AND token = ? AND claim = ?';
const heldParams = (stale: StaleEntity) => [
  stale.workspace_id,
  stale.entity_id,
  stale.token,
  stale.claim
];

export class SqliteReadinessDatabase extends SqliteDatabaseBase implements ReadinessDatabase {
  async replaceForRoot(workspaceId: string, rootId: string, rows: ReadinessStatusRow[]) {
    this.run('DELETE FROM readiness_status WHERE workspace_id = ? AND entity_id = ?', [
      workspaceId,
      rootId
    ]);
    for (const row of rows) {
      this.run(
        `INSERT INTO readiness_status (workspace_id, entity_id, channel, locale, status)
         VALUES (?, ?, ?, ?, ?)`,
        [workspaceId, rootId, row.channel, row.locale, row.status]
      );
    }
  }

  async listForRoot(workspaceId: string, rootId: string) {
    return this.all<ReadinessStatusRow>(
      `SELECT channel, locale, status FROM readiness_status
       WHERE workspace_id = ? AND entity_id = ? ORDER BY channel, locale`,
      [workspaceId, rootId],
      row => row as ReadinessStatusRow
    );
  }

  async markStale(workspaceId: string, { entityIds }: ReadinessSelector, token: string, now: Date) {
    const roots =
      entityIds === undefined
        ? 'SELECT id FROM entity WHERE workspace_id = ? AND parent_id IS NULL'
        : `WITH RECURSIVE up(id, parent_id) AS (
             SELECT id, parent_id FROM entity
               WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))
             UNION SELECT p.id, p.parent_id FROM up JOIN entity p ON p.id = up.parent_id
               WHERE p.workspace_id = ?)
           SELECT id FROM up WHERE parent_id IS NULL`;
    this.run(
      `INSERT INTO readiness_stale
         (workspace_id, entity_id, token, attempts, priority, next_attempt_at)
       SELECT ?, r.id, ?, 0, ?, ? FROM (${roots}) r WHERE TRUE
       ON CONFLICT (workspace_id, entity_id) DO UPDATE SET
         token = excluded.token, attempts = 0, next_attempt_at = excluded.next_attempt_at,
         priority = MIN(priority, excluded.priority)`,
      [
        workspaceId,
        token,
        entityIds === undefined ? 1 : 0,
        now.toISOString(),
        ...(entityIds === undefined
          ? [workspaceId]
          : [workspaceId, JSON.stringify(entityIds), workspaceId])
      ]
    );
  }

  async claimStale(now: Date, leaseUntil: Date, limit: number, claim: string) {
    const due = this.all<Omit<StaleEntity, 'claim'>>(
      `SELECT workspace_id, entity_id, token, attempts FROM readiness_stale
       WHERE next_attempt_at <= ? ORDER BY priority, next_attempt_at, entity_id LIMIT ?`,
      [now.toISOString(), limit],
      row => row as Omit<StaleEntity, 'claim'>
    );
    for (const stale of due) {
      this.run(
        `UPDATE readiness_stale SET next_attempt_at = ?, claim = ?
         WHERE workspace_id = ? AND entity_id = ?`,
        [leaseUntil.toISOString(), claim, stale.workspace_id, stale.entity_id]
      );
    }
    return due.map(stale => ({ ...stale, claim }));
  }

  async holdsStale(stale: StaleEntity) {
    return this.get(`SELECT 1 FROM readiness_stale WHERE ${HELD}`, heldParams(stale)) !== null;
  }

  async clearStale(stale: StaleEntity) {
    this.run(`DELETE FROM readiness_stale WHERE ${HELD}`, heldParams(stale));
  }

  async retryStale(stale: StaleEntity, at: Date) {
    this.run(`UPDATE readiness_stale SET next_attempt_at = ?, attempts = ? WHERE ${HELD}`, [
      at.toISOString(),
      stale.attempts,
      ...heldParams(stale)
    ]);
  }
}
