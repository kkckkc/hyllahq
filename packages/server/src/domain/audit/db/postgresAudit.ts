import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { AuditDatabase, AuditEntryDb, AuditEventDb, AuditFilter } from './auditDatabase';

/** Escapes LIKE wildcards so that the search text is matched literally. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, match => `\\${match}`)}%`;

export class PostgresAuditDatabase extends PostgresDatabaseBase implements AuditDatabase {
  private json(value: unknown) {
    return value == null ? null : this.sql.json(value as postgres.JSONValue);
  }

  async insertEvents(events: AuditEventDb[]) {
    for (const event of events) {
      await this.sql`
        INSERT INTO audit_event (change_set_id, ordinal, workspace_id, target_kind, target_id,
          target_label, action, schema_version, entity_id, old_value, new_value)
        VALUES (${event.change_set_id}, ${event.ordinal}, ${event.workspace_id},
          ${event.target_kind}, ${event.target_id}, ${event.target_label}, ${event.action},
          ${event.schema_version}, ${event.entity_id}, ${this.json(event.old_value)},
          ${this.json(event.new_value)})
      `.catch(normalizePostgresError);
    }
  }

  async nextSchemaVersion(workspaceId: string, kind: string, targetId: string) {
    const rows = await this.sql<{ latest: number | null }[]>`
      SELECT MAX(schema_version)::int AS latest FROM audit_event
      WHERE workspace_id = ${workspaceId} AND target_kind = ${kind} AND target_id = ${targetId}
    `.catch(normalizePostgresError);
    return (rows[0]?.latest ?? 0) + 1;
  }

  async listEntries(filter: AuditFilter) {
    const q = filter.q === undefined ? undefined : like(filter.q);
    const where = this.sql`
      WHERE e.workspace_id = ${filter.workspaceId}
      ${q === undefined ? this.sql`` : this.sql`AND (e.target_label ILIKE ${q} OR e.target_id ILIKE ${q} OR e.entity_id ILIKE ${q})`}
      ${filter.kind === undefined ? this.sql`` : this.sql`AND e.target_kind = ${filter.kind}`}
      ${filter.action === undefined ? this.sql`` : this.sql`AND e.action = ${filter.action}`}
      ${filter.actor === undefined ? this.sql`` : this.sql`AND c.actor = ${filter.actor}`}
      ${filter.targetId === undefined ? this.sql`` : this.sql`AND e.target_id = ${filter.targetId}`}
      ${filter.entityId === undefined ? this.sql`` : this.sql`AND e.entity_id = ${filter.entityId}`}
      ${filter.from === undefined ? this.sql`` : this.sql`AND c.created_at >= ${filter.from}`}
      ${filter.to === undefined ? this.sql`` : this.sql`AND c.created_at <= ${filter.to}`}
    `;
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
      FROM audit_event e JOIN change_set c ON c.id = e.change_set_id ${where}
    `.catch(normalizePostgresError);
    const items = await this.sql<AuditEntryDb[]>`
      SELECT e.*, c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at
      FROM audit_event e JOIN change_set c ON c.id = e.change_set_id ${where}
      ORDER BY c.sequence DESC, e.ordinal LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]!.total };
  }

  async deleteBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM audit_event WHERE change_set_id IN
        (SELECT id FROM change_set WHERE created_at < ${before})
    `.catch(normalizePostgresError);
    return result.count;
  }
}
