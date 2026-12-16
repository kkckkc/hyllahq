import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { AuditDatabase, AuditEntryDb, AuditFilter } from './auditDatabase';

const parse = (json: unknown) => (typeof json === 'string' ? JSON.parse(json) : null);
const stringify = (value: unknown) => (value == null ? null : JSON.stringify(value));

const mapEntry = (row: Record<string, unknown>): AuditEntryDb =>
  ({
    ...row,
    old_value: parse(row['old_value']),
    new_value: parse(row['new_value']),
    created_at: new Date(row['created_at'] as string)
  }) as AuditEntryDb;

/** Escapes LIKE wildcards so that the search text is matched literally. */
const like = (text: string) => `%${text.replace(/[\\%_]/g, match => `\\${match}`)}%`;

/** Every entry of one workspace: its change events and the security events shown in it. */
const entries = (filter: AuditFilter) => {
  const branch = (first: string) => {
    const clauses = [first];
    const params: unknown[] = [filter.workspaceId];
    const add = (clause: string, ...values: unknown[]) => {
      clauses.push(clause);
      params.push(...values);
    };
    return { clauses, params, add };
  };

  const changes = branch('e.workspace_id = ?');
  const security = branch('w.workspace_id = ?');
  if (filter.q !== undefined) {
    const q = like(filter.q);
    changes.add(
      `(e.target_label LIKE ? ESCAPE '\\' OR e.target_id LIKE ? ESCAPE '\\'
        OR e.entity_id LIKE ? ESCAPE '\\')`,
      q,
      q,
      q
    );
    security.add(`(s.username LIKE ? ESCAPE '\\' OR s.client_ip LIKE ? ESCAPE '\\')`, q, q);
  }
  if (filter.kind === 'security') changes.add('1 = 0');
  else if (filter.kind !== undefined) {
    changes.add('e.target_kind = ?', filter.kind);
    security.add('1 = 0');
  }
  // Security events have no action and are about no definition or record
  if (
    filter.action !== undefined ||
    filter.targetId !== undefined ||
    filter.entityId !== undefined
  ) {
    security.add('1 = 0');
  }
  if (filter.action !== undefined) changes.add('e.action = ?', filter.action);
  if (filter.targetId !== undefined) changes.add('e.target_id = ?', filter.targetId);
  if (filter.entityId !== undefined) changes.add('e.entity_id = ?', filter.entityId);
  if (filter.actor !== undefined) {
    changes.add('c.actor = ?', filter.actor);
    security.add('COALESCE(s.actor_user_id, s.user_id) = ?', filter.actor);
  }
  if (filter.from !== undefined) {
    changes.add('c.created_at >= ?', filter.from.toISOString());
    security.add('s.occurred_at >= ?', filter.from.toISOString());
  }
  if (filter.to !== undefined) {
    changes.add('c.created_at <= ?', filter.to.toISOString());
    security.add('s.occurred_at <= ?', filter.to.toISOString());
  }

  return {
    sql: `
      SELECT e.change_set_id || ':' || e.ordinal AS id, c.sequence, e.ordinal, e.target_kind,
        e.target_id, e.target_label, e.action, NULL AS security_type, NULL AS client_ip,
        e.schema_version, e.entity_id, e.old_value, e.new_value, c.actor, c.token, c.job,
        c.source, c.message, c.created_at
      FROM audit_event e JOIN change_set c ON c.id = e.change_set_id
      WHERE ${changes.clauses.join(' AND ')}
      UNION ALL
      SELECT s.id, NULL, NULL, 'security', COALESCE(s.user_id, s.username), s.username, NULL,
        s.type, s.client_ip, NULL, NULL, NULL, NULL, COALESCE(s.actor_user_id, s.user_id),
        CASE WHEN s.type = 'api_token_new_location' THEN s.target_token_id END, NULL,
        'security', NULL, s.occurred_at
      FROM security_event_workspace w JOIN auth_security_event s ON s.id = w.event_id
      WHERE ${security.clauses.join(' AND ')}`,
    params: [...changes.params, ...security.params]
  };
};

export class SqliteAuditDatabase extends SqliteDatabaseBase implements AuditDatabase {
  async insertEvents(events: Parameters<AuditDatabase['insertEvents']>[0]) {
    for (const event of events) {
      this.run(
        `INSERT INTO audit_event (change_set_id, ordinal, workspace_id, target_kind, target_id,
           target_label, action, schema_version, entity_id, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          event.change_set_id,
          event.ordinal,
          event.workspace_id,
          event.target_kind,
          event.target_id,
          event.target_label,
          event.action,
          event.schema_version,
          event.entity_id,
          stringify(event.old_value),
          stringify(event.new_value)
        ]
      );
    }
  }

  async nextSchemaVersion(workspaceId: string, kind: string, targetId: string) {
    const row = this.get<{ latest: number | null }>(
      `SELECT MAX(schema_version) AS latest FROM audit_event
       WHERE workspace_id = ? AND target_kind = ? AND target_id = ?`,
      [workspaceId, kind, targetId]
    );
    return (row?.latest ?? 0) + 1;
  }

  async listEntries(filter: AuditFilter) {
    const { sql, params } = entries(filter);
    const { total } = this.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM (${sql}) AS log`,
      params
    )!;
    const { after } = filter;
    const at = after?.created_at.toISOString();
    const sequence = after?.sequence ?? 0;
    const ordinal = after?.ordinal ?? 0;
    const items = this.all(
      `SELECT * FROM (${sql}) AS log
       ${
         after === undefined
           ? ''
           : `WHERE created_at < ? OR (created_at = ? AND (COALESCE(sequence, 0) < ?
                OR (COALESCE(sequence, 0) = ? AND (COALESCE(ordinal, 0) > ?
                  OR (COALESCE(ordinal, 0) = ? AND id > ?)))))`
       }
       ORDER BY created_at DESC, COALESCE(sequence, 0) DESC, COALESCE(ordinal, 0), id
       LIMIT ? OFFSET ?`,
      [
        ...params,
        ...(after === undefined ? [] : [at, at, sequence, sequence, ordinal, ordinal, after.id]),
        filter.limit,
        filter.offset
      ],
      mapEntry
    );
    return { items, total };
  }

  async deleteBefore(before: Date) {
    const result = this.run(
      `DELETE FROM audit_event WHERE change_set_id IN
         (SELECT id FROM change_set WHERE created_at < ?)
       AND (schema_version IS NULL OR EXISTS
         (SELECT 1 FROM audit_event newer
          WHERE newer.workspace_id = audit_event.workspace_id
            AND newer.target_kind = audit_event.target_kind
            AND newer.target_id = audit_event.target_id
            AND newer.schema_version > audit_event.schema_version))`,
      [before.toISOString()]
    );
    return result.changes;
  }
}
