import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { AuditEventDb } from '../../audit/db/auditDatabase';
import type { EntityChangeDb } from '../../history/db/historyDatabase';
import {
  AUDIT_KINDS_NOT_IN_FEED,
  type ChangeSetEventsDb,
  type EventsDatabase
} from './eventsDatabase';

const parse = (json: unknown) => (typeof json === 'string' ? JSON.parse(json) : null);

const withValues = <T>(row: Record<string, unknown>) =>
  ({
    ...row,
    old_value: parse(row['old_value']),
    new_value: parse(row['new_value'])
  }) as T;

const placeholders = (count: number) => Array.from({ length: count }, () => '?').join(', ');

export class SqliteEventsDatabase extends SqliteDatabaseBase implements EventsDatabase {
  async listChangeSetsAfter(workspaceId: string, after: number, limit: number) {
    const sets = this.all(
      `SELECT id, sequence, actor, token, job, source, message, created_at FROM change_set
       WHERE workspace_id = ? AND sequence > ? ORDER BY sequence LIMIT ?`,
      [workspaceId, after, limit],
      row =>
        ({
          ...row,
          created_at: new Date(row['created_at'] as string),
          entity_changes: [],
          audit_events: []
        }) as unknown as ChangeSetEventsDb
    );
    if (sets.length === 0) return [];
    const byId = new Map(sets.map(set => [set.id, set]));
    const ids = [...byId.keys()];
    for (const change of this.all(
      `SELECT * FROM entity_change WHERE change_set_id IN (${placeholders(ids.length)})
       ORDER BY change_set_id, ordinal`,
      ids,
      row => withValues<EntityChangeDb>(row)
    )) {
      byId.get(change.change_set_id)!.entity_changes.push(change);
    }
    for (const event of this.all(
      `SELECT * FROM audit_event WHERE change_set_id IN (${placeholders(ids.length)})
         AND target_kind NOT IN (${placeholders(AUDIT_KINDS_NOT_IN_FEED.length)})
       ORDER BY change_set_id, ordinal`,
      [...ids, ...AUDIT_KINDS_NOT_IN_FEED],
      row => withValues<AuditEventDb>(row)
    )) {
      byId.get(event.change_set_id)!.audit_events.push(event);
    }
    return sets;
  }

  async headSequence(workspaceId: string) {
    return (
      this.get<{ head: number | null }>(
        'SELECT MAX(sequence) AS head FROM change_set WHERE workspace_id = ?',
        [workspaceId]
      )?.head ?? 0
    );
  }
}
