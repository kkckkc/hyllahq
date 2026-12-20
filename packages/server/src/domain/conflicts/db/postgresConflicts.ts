import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ConflictAddress,
  ConflictDb,
  ConflictFilter,
  ConflictsDatabase
} from './conflictsDatabase';

export class PostgresConflictsDatabase extends PostgresDatabaseBase implements ConflictsDatabase {
  private json(value: unknown) {
    return this.sql.json(value as postgres.JSONValue);
  }

  async upsertOpen(conflict: ConflictDb) {
    const updated = await this.sql<ConflictDb[]>`
      UPDATE value_conflict SET manual_value = ${this.json(conflict.manual_value)},
        upstream_value = ${this.json(conflict.upstream_value)}, job = ${conflict.job},
        updated_at = ${conflict.updated_at}
      WHERE workspace_id = ${conflict.workspace_id} AND entity_id = ${conflict.entity_id}
        AND attribute_id = ${conflict.attribute_id} AND locale = ${conflict.locale}
        AND catalog = ${conflict.catalog} AND channel = ${conflict.channel}
        AND source = ${conflict.source} AND status = 'open'
      RETURNING *
    `.catch(normalizePostgresError);
    if (updated[0]) return updated[0];
    const inserted = await this.sql<ConflictDb[]>`
      INSERT INTO value_conflict (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
        source, manual_value, upstream_value, job, status, resolved_by, resolved_at, created_at,
        updated_at)
      VALUES (${conflict.id}, ${conflict.workspace_id}, ${conflict.entity_id},
        ${conflict.attribute_id}, ${conflict.locale}, ${conflict.catalog}, ${conflict.channel},
        ${conflict.source},
        ${this.json(conflict.manual_value)}, ${this.json(conflict.upstream_value)},
        ${conflict.job}, 'open', NULL, NULL, ${conflict.created_at}, ${conflict.updated_at})
      RETURNING *
    `.catch(normalizePostgresError);
    return inserted[0]!;
  }

  async listOpenAt(address: ConflictAddress) {
    return await this.sql<ConflictDb[]>`
      SELECT * FROM value_conflict
      WHERE workspace_id = ${address.workspace_id} AND entity_id = ${address.entity_id}
        AND attribute_id = ${address.attribute_id} AND locale = ${address.locale}
        AND catalog = ${address.catalog} AND channel = ${address.channel} AND status = 'open'
      ORDER BY source
    `.catch(normalizePostgresError);
  }

  async listOpenForEntities(workspaceId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    return await this.sql<ConflictDb[]>`
      SELECT * FROM value_conflict
      WHERE workspace_id = ${workspaceId} AND status = 'open' AND entity_id IN ${this.sql(entityIds)}
    `.catch(normalizePostgresError);
  }

  async getConflict(workspaceId: string, id: string) {
    const rows = await this.sql<ConflictDb[]>`
      SELECT * FROM value_conflict WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listConflicts(workspaceId: string, filter: ConflictFilter) {
    const optional = (column: string, value: string | undefined) =>
      value === undefined ? this.sql`` : this.sql`AND ${this.sql(column)} = ${value}`;
    return await this.sql<ConflictDb[]>`
      SELECT * FROM value_conflict
      WHERE workspace_id = ${workspaceId} AND status = ${filter.status}
        ${optional('entity_id', filter.entity_id)}
        ${optional('attribute_id', filter.attribute_id)}
        ${optional('source', filter.source)}
        ${optional('job', filter.job)}
      ORDER BY updated_at DESC, id
    `.catch(normalizePostgresError);
  }

  async closeConflict(
    workspaceId: string,
    id: string,
    status: Exclude<ConflictDb['status'], 'open'>,
    resolvedBy: string | null,
    at: Date,
    expectedUpdatedAt?: Date
  ) {
    const result = await this.sql`
      UPDATE value_conflict SET status = ${status}, resolved_by = ${resolvedBy}, resolved_at = ${at},
        updated_at = ${at}
      WHERE workspace_id = ${workspaceId} AND id = ${id} AND status = 'open'
        ${expectedUpdatedAt ? this.sql`AND updated_at = ${expectedUpdatedAt}` : this.sql``}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
