import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { AuditEventDb } from '../../audit/db/auditDatabase';
import type { EntityChangeDb } from '../../history/db/historyDatabase';
import {
  AUDIT_KINDS_NOT_IN_FEED,
  type ChangeSetEventsDb,
  type EventsDatabase
} from './eventsDatabase';

export class PostgresEventsDatabase extends PostgresDatabaseBase implements EventsDatabase {
  async listChangeSetsAfter(workspaceId: string, after: number, limit: number) {
    const rows = await this.sql<Omit<ChangeSetEventsDb, 'entity_changes' | 'audit_events'>[]>`
      SELECT id, sequence, actor, token, job, source, message, created_at FROM change_set
      WHERE workspace_id = ${workspaceId} AND sequence > ${after}
      ORDER BY sequence LIMIT ${limit}
    `.catch(normalizePostgresError);
    if (rows.length === 0) return [];
    const sets: ChangeSetEventsDb[] = rows.map(row => ({
      ...row,
      entity_changes: [],
      audit_events: []
    }));
    const byId = new Map(sets.map(set => [set.id, set]));
    const ids = [...byId.keys()];
    const changes = await this.sql<EntityChangeDb[]>`
      SELECT * FROM entity_change WHERE change_set_id IN ${this.sql(ids)}
      ORDER BY change_set_id, ordinal
    `.catch(normalizePostgresError);
    for (const change of changes) byId.get(change.change_set_id)!.entity_changes.push(change);
    const events = await this.sql<AuditEventDb[]>`
      SELECT * FROM audit_event WHERE change_set_id IN ${this.sql(ids)}
        AND target_kind NOT IN ${this.sql([...AUDIT_KINDS_NOT_IN_FEED])}
      ORDER BY change_set_id, ordinal
    `.catch(normalizePostgresError);
    for (const event of events) byId.get(event.change_set_id)!.audit_events.push(event);
    return sets;
  }

  async headSequence(workspaceId: string) {
    const rows = await this.sql<{ head: number | null }[]>`
      SELECT MAX(sequence)::int AS head FROM change_set WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.head ?? 0;
  }
}
