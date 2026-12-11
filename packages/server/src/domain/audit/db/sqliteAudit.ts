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

const conditions = (filter: AuditFilter) => {
  const clauses = ['e.workspace_id = ?'];
  const params: unknown[] = [filter.workspaceId];
  const add = (clause: string, ...values: unknown[]) => {
    clauses.push(clause);
    params.push(...values);
  };
  if (filter.q !== undefined) {
    add(
      `(e.target_label LIKE ? ESCAPE '\\' OR e.target_id LIKE ? ESCAPE '\\'
        OR e.entity_id LIKE ? ESCAPE '\\')`,
      like(filter.q),
      like(filter.q),
      like(filter.q)
    );
  }
  if (filter.kind !== undefined) add('e.target_kind = ?', filter.kind);
  if (filter.action !== undefined) add('e.action = ?', filter.action);
  if (filter.actor !== undefined) add('c.actor = ?', filter.actor);
  if (filter.targetId !== undefined) add('e.target_id = ?', filter.targetId);
  if (filter.entityId !== undefined) add('e.entity_id = ?', filter.entityId);
  if (filter.from !== undefined) add('c.created_at >= ?', filter.from.toISOString());
  if (filter.to !== undefined) add('c.created_at <= ?', filter.to.toISOString());
  return { where: `WHERE ${clauses.join(' AND ')}`, params };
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
    const { where, params } = conditions(filter);
    const from = `FROM audit_event e JOIN change_set c ON c.id = e.change_set_id ${where}`;
    const { total } = this.get<{ total: number }>(`SELECT COUNT(*) AS total ${from}`, params)!;
    const items = this.all(
      `SELECT e.*, c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at ${from}
       ORDER BY c.sequence DESC, e.ordinal LIMIT ? OFFSET ?`,
      [...params, filter.limit, filter.offset],
      mapEntry
    );
    return { items, total };
  }

  async deleteBefore(before: Date) {
    const result = this.run(
      `DELETE FROM audit_event WHERE change_set_id IN
         (SELECT id FROM change_set WHERE created_at < ?)`,
      [before.toISOString()]
    );
    return result.changes;
  }
}
