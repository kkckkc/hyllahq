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

  /** Every entry of one workspace: its change events and the security events shown in it. */
  private entries(filter: AuditFilter) {
    const q = filter.q === undefined ? undefined : like(filter.q);
    const none = this.sql`AND FALSE`;
    const when = <T>(value: T | undefined, clause: (value: T) => postgres.Fragment) =>
      value === undefined ? this.sql`` : clause(value);
    // Security events have no action and are about no definition or record
    const noSecurity =
      (filter.kind !== undefined && filter.kind !== 'security') ||
      filter.action !== undefined ||
      filter.targetId !== undefined ||
      filter.entityId !== undefined;
    return this.sql`
      SELECT e.change_set_id || ':' || e.ordinal AS id, c.sequence, e.ordinal, e.target_kind,
        e.target_id, e.target_label, e.action, NULL::text AS security_type,
        NULL::text AS client_ip, e.schema_version, e.entity_id, e.old_value, e.new_value,
        c.actor, c.token, c.job, c.source, c.message, c.created_at
      FROM audit_event e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${filter.workspaceId}
      ${when(q, q => this.sql`AND (e.target_label ILIKE ${q} OR e.target_id ILIKE ${q} OR e.entity_id ILIKE ${q})`)}
      ${when(filter.kind, kind => (kind === 'security' ? none : this.sql`AND e.target_kind = ${kind}`))}
      ${when(filter.action, action => this.sql`AND e.action = ${action}`)}
      ${when(filter.actor, actor => this.sql`AND c.actor = ${actor}`)}
      ${when(filter.targetId, id => this.sql`AND e.target_id = ${id}`)}
      ${when(filter.entityId, id => this.sql`AND e.entity_id = ${id}`)}
      ${when(filter.from, from => this.sql`AND c.created_at >= ${from}`)}
      ${when(filter.to, to => this.sql`AND c.created_at <= ${to}`)}
      UNION ALL
      SELECT s.id, NULL, NULL, 'security', COALESCE(s.user_id, s.username), s.username, NULL,
        s.type, s.client_ip, NULL, NULL, NULL, NULL, COALESCE(s.actor_user_id, s.user_id),
        CASE WHEN s.type = 'api_token_new_location' THEN s.target_token_id END, NULL,
        'security', NULL, s.occurred_at
      FROM security_event_workspace w JOIN auth_security_event s ON s.id = w.event_id
      WHERE w.workspace_id = ${filter.workspaceId}
      ${noSecurity ? none : this.sql``}
      ${when(q, q => this.sql`AND (s.username ILIKE ${q} OR s.client_ip ILIKE ${q})`)}
      ${when(filter.actor, actor => this.sql`AND COALESCE(s.actor_user_id, s.user_id) = ${actor}`)}
      ${when(filter.from, from => this.sql`AND s.occurred_at >= ${from}`)}
      ${when(filter.to, to => this.sql`AND s.occurred_at <= ${to}`)}
    `;
  }

  async listEntries(filter: AuditFilter) {
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM (${this.entries(filter)}) AS log
    `.catch(normalizePostgresError);
    const { after } = filter;
    const sequence = after?.sequence ?? 0;
    const ordinal = after?.ordinal ?? 0;
    const items = await this.sql<AuditEntryDb[]>`
      SELECT * FROM (${this.entries(filter)}) AS log
      ${
        after === undefined
          ? this.sql``
          : this.sql`WHERE created_at < ${after.created_at}
              OR (created_at = ${after.created_at} AND (COALESCE(sequence, 0) < ${sequence}
                OR (COALESCE(sequence, 0) = ${sequence} AND (COALESCE(ordinal, 0) > ${ordinal}
                  OR (COALESCE(ordinal, 0) = ${ordinal} AND id > ${after.id})))))`
      }
      ORDER BY created_at DESC, COALESCE(sequence, 0) DESC, COALESCE(ordinal, 0), id
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]!.total };
  }

  async deleteBefore(before: Date) {
    const result = await this.sql`
      DELETE FROM audit_event WHERE change_set_id IN
        (SELECT id FROM change_set WHERE created_at < ${before})
      AND (schema_version IS NULL OR EXISTS
        (SELECT 1 FROM audit_event newer
         WHERE newer.workspace_id = audit_event.workspace_id
           AND newer.target_kind = audit_event.target_kind
           AND newer.target_id = audit_event.target_id
           AND newer.schema_version > audit_event.schema_version))
    `.catch(normalizePostgresError);
    return result.count;
  }
}
