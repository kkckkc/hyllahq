import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { EntityChangeDb, HistoryDatabase, HistoryVersionDb } from './historyDatabase';

export class PostgresHistoryDatabase extends PostgresDatabaseBase implements HistoryDatabase {
  private json(value: unknown) {
    return value == null ? null : this.sql.json(value as postgres.JSONValue);
  }

  async insertChanges(changes: EntityChangeDb[]) {
    for (const change of changes) {
      await this.sql`
        INSERT INTO entity_change (change_set_id, ordinal, workspace_id, entity_id, kind,
          target_key, old_value, new_value)
        VALUES (${change.change_set_id}, ${change.ordinal}, ${change.workspace_id},
          ${change.entity_id}, ${change.kind}, ${change.target_key},
          ${this.json(change.old_value)}, ${this.json(change.new_value)})
      `.catch(normalizePostgresError);
    }
  }

  async listVersions(workspaceId: string, entityId: string, limit: number, offset: number) {
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(DISTINCT change_set_id)::int AS total FROM entity_change
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    const items = await this.sql<HistoryVersionDb[]>`
      SELECT c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at, COUNT(*)::int AS change_count
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
      GROUP BY c.id ORDER BY c.sequence DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]!.total };
  }

  async listChangesAt(workspaceId: string, entityId: string, sequence: number) {
    const versions = await this.sql<HistoryVersionDb[]>`
      SELECT c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at, COUNT(*)::int AS change_count
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
        AND c.sequence = ${sequence}
      GROUP BY c.id
    `.catch(normalizePostgresError);
    const version = versions[0];
    if (!version) return null;
    const changes = await this.listChangesBetween(workspaceId, entityId, sequence - 1, sequence);
    return {
      version,
      changes: changes.map(({ sequence: _sequence, ...change }) => change)
    };
  }

  async listChangesBetween(workspaceId: string, entityId: string, after: number, upTo: number) {
    const rows = await this.sql<(EntityChangeDb & { sequence: number })[]>`
      SELECT e.*, c.sequence
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
        AND c.sequence > ${after} AND c.sequence <= ${upTo}
      ORDER BY c.sequence, e.ordinal
    `.catch(normalizePostgresError);
    return [...rows];
  }
}
