import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ChangeCursor,
  EntityChangeDb,
  HistoryDatabase,
  HistoryVersionDb
} from './historyDatabase';

export class PostgresHistoryDatabase extends PostgresDatabaseBase implements HistoryDatabase {
  private json(value: unknown) {
    return value == null ? null : this.sql.json(value as postgres.JSONValue);
  }

  private altVisibility(locales: 'all' | readonly string[]) {
    if (locales === 'all') return this.sql``;
    return this.sql`AND (e.kind <> 'asset_alt' OR (strpos(e.target_key, '|') > 1
      AND substr(e.target_key, strpos(e.target_key, '|') + 1) = ANY(${[...locales]}::text[])))`;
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

  async listVersions(
    workspaceId: string,
    entityId: string,
    limit: number,
    offset: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const visible = this.altVisibility(altLocales);
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(DISTINCT e.change_set_id)::int AS total FROM entity_change e
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId} ${visible}
    `.catch(normalizePostgresError);
    const items = await this.sql<HistoryVersionDb[]>`
      SELECT c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at, COUNT(*)::int AS change_count
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId} ${visible}
      GROUP BY c.id ORDER BY c.sequence DESC LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    return { items: [...items], total: counts[0]!.total };
  }

  async listChangesAt(
    workspaceId: string,
    entityId: string,
    sequence: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const versions = await this.sql<HistoryVersionDb[]>`
      SELECT c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at, COUNT(*)::int AS change_count
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
        AND c.sequence = ${sequence} ${this.altVisibility(altLocales)}
      GROUP BY c.id
    `.catch(normalizePostgresError);
    const version = versions[0];
    if (!version) return null;
    const changes = await this.listChangesBetween(
      workspaceId,
      entityId,
      sequence - 1,
      sequence,
      altLocales
    );
    return {
      version,
      changes: changes.map(({ sequence: _sequence, ...change }) => change)
    };
  }

  async listValueChangesByJob(
    workspaceId: string,
    job: string,
    after: ChangeCursor | null,
    limit: number
  ) {
    const rows = await this.sql<(EntityChangeDb & { sequence: number })[]>`
      SELECT e.*, c.sequence
      FROM change_set c JOIN entity_change e ON e.change_set_id = c.id
      WHERE c.workspace_id = ${workspaceId} AND c.job = ${job} AND e.kind = 'value'
        AND (c.sequence, e.ordinal) > (${after?.sequence ?? -1}, ${after?.ordinal ?? -1})
      ORDER BY c.sequence, e.ordinal LIMIT ${limit}
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listValueChangesByJobAtTarget(
    workspaceId: string,
    job: string,
    entityId: string,
    targetKey: string
  ) {
    const rows = await this.sql<(EntityChangeDb & { sequence: number })[]>`
      SELECT e.*, c.sequence
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
        AND e.kind = 'value' AND e.target_key = ${targetKey} AND c.job = ${job}
      ORDER BY c.sequence, e.ordinal
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listChangesBetween(
    workspaceId: string,
    entityId: string,
    after: number,
    upTo: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const rows = await this.sql<(EntityChangeDb & { sequence: number })[]>`
      SELECT e.*, c.sequence
      FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
      WHERE e.workspace_id = ${workspaceId} AND e.entity_id = ${entityId}
        AND c.sequence > ${after} AND c.sequence <= ${upTo}::bigint ${this.altVisibility(altLocales)}
      ORDER BY c.sequence, e.ordinal
    `.catch(normalizePostgresError);
    return [...rows];
  }
}
