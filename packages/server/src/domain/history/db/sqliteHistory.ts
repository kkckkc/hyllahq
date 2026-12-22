import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ChangeCursor,
  ChangeTargetDb,
  EntityChangeDb,
  HistoryDatabase,
  LoggedChangeDb,
  HistoryVersionDb
} from './historyDatabase';

const parse = (json: unknown) => (typeof json === 'string' ? JSON.parse(json) : null);
const stringify = (value: unknown) => (value == null ? null : JSON.stringify(value));

const mapChange = (row: Record<string, unknown>) =>
  ({
    ...row,
    old_value: parse(row['old_value']),
    new_value: parse(row['new_value'])
  }) as EntityChangeDb & { sequence: number };

const mapVersion = (row: Record<string, unknown>) =>
  ({
    ...row,
    created_at: new Date(row['created_at'] as string)
  }) as HistoryVersionDb;

/** Its one parameter is the id of the record, twice over. */
const versionColumns = `c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at,
  COALESCE(NULLIF(SUM(e.entity_id = ?), 0), COUNT(*)) AS change_count,
  CASE WHEN SUM(e.entity_id = ?) > 0 THEN NULL ELSE MIN(e.entity_id) END AS merged_record`;

const ofEntities = (entityIds: readonly string[]) =>
  `e.entity_id IN (${entityIds.map(() => '?').join(', ')})`;

const altVisibility = (locales: 'all' | readonly string[]) =>
  locales === 'all'
    ? { clause: '', params: [] }
    : {
        clause: `AND (e.kind <> 'asset_alt' OR (instr(e.target_key, '|') > 1
          AND substr(e.target_key, instr(e.target_key, '|') + 1) IN (SELECT value FROM json_each(?))))`,
        params: [JSON.stringify(locales)]
      };

export class SqliteHistoryDatabase extends SqliteDatabaseBase implements HistoryDatabase {
  async listChangeSet(workspaceId: string, id: string) {
    return this.all(
      'SELECT * FROM entity_change WHERE workspace_id = ? AND change_set_id = ? ORDER BY ordinal',
      [workspaceId, id],
      mapChange
    );
  }

  async insertChanges(changes: EntityChangeDb[]) {
    for (const change of changes) {
      this.run(
        `INSERT INTO entity_change (change_set_id, ordinal, workspace_id, entity_id, kind,
           target_key, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          change.change_set_id,
          change.ordinal,
          change.workspace_id,
          change.entity_id,
          change.kind,
          change.target_key,
          stringify(change.old_value),
          stringify(change.new_value)
        ]
      );
    }
  }

  async listVersions(
    workspaceId: string,
    entityIds: readonly string[],
    limit: number,
    offset: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    const [entityId] = entityIds;
    const { total } = this.get<{ total: number }>(
      `SELECT COUNT(DISTINCT e.change_set_id) AS total FROM entity_change e
       WHERE e.workspace_id = ? AND ${ofEntities(entityIds)} ${clause}`,
      [workspaceId, ...entityIds, ...params]
    )!;
    const items = this.all(
      `SELECT ${versionColumns}
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND ${ofEntities(entityIds)} ${clause}
       GROUP BY c.id ORDER BY c.sequence DESC LIMIT ? OFFSET ?`,
      [entityId, entityId, workspaceId, ...entityIds, ...params, limit, offset],
      mapVersion
    );
    return { items, total };
  }

  async listChangesAt(
    workspaceId: string,
    entityIds: readonly string[],
    sequence: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    const [entityId] = entityIds;
    const version = this.all(
      `SELECT ${versionColumns}
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND ${ofEntities(entityIds)} AND c.sequence = ? ${clause}
       GROUP BY c.id`,
      [entityId, entityId, workspaceId, ...entityIds, sequence, ...params],
      mapVersion
    )[0];
    if (!version) return null;
    const shown = version.merged_record === null ? [entityId!] : entityIds;
    const changes = this.all(
      `SELECT e.*, c.sequence
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND ${ofEntities(shown)} AND c.sequence = ? ${clause}
       ORDER BY e.ordinal`,
      [workspaceId, ...shown, sequence, ...params],
      mapChange
    );
    return { version, changes };
  }

  async latestVersionAt(
    workspaceId: string,
    entityId: string,
    sequence: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    return this.get<{ sequence: number | null }>(
      `SELECT MAX(c.sequence) AS sequence
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND e.entity_id = ? AND c.sequence <= ? ${clause}`,
      [workspaceId, entityId, sequence, ...params]
    )!.sequence;
  }

  async listChangeTargets(
    workspaceId: string,
    entityIds: readonly string[],
    sequences: readonly number[],
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    return this.all(
      `SELECT c.sequence, e.entity_id, e.kind, e.target_key,
         e.old_value IS NOT NULL AS had_old, e.new_value IS NOT NULL AS has_new
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND ${ofEntities(entityIds)}
         AND c.sequence IN (SELECT value FROM json_each(?)) ${clause}
       ORDER BY c.sequence, e.ordinal`,
      [workspaceId, ...entityIds, JSON.stringify(sequences), ...params],
      row =>
        ({
          ...row,
          had_old: Boolean(row['had_old']),
          has_new: Boolean(row['has_new'])
        }) as ChangeTargetDb
    );
  }

  async listChangeLog(
    workspaceId: string,
    entityIds: readonly string[],
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    return this.all(
      `SELECT e.*, c.sequence, c.actor, c.token, c.job, c.source, c.message, c.created_at
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND ${ofEntities(entityIds)} ${clause}
       ORDER BY c.sequence DESC, e.ordinal`,
      [workspaceId, ...entityIds, ...params],
      row =>
        ({
          ...mapChange(row),
          created_at: new Date(row['created_at'] as string)
        }) as LoggedChangeDb
    );
  }

  async listValueChangesByJob(
    workspaceId: string,
    job: string,
    after: ChangeCursor | null,
    limit: number
  ) {
    return this.all(
      `SELECT e.*, c.sequence
       FROM change_set c JOIN entity_change e ON e.change_set_id = c.id
       WHERE c.workspace_id = ? AND c.job = ? AND e.kind = 'value'
         AND (c.sequence, e.ordinal) > (?, ?)
       ORDER BY c.sequence, e.ordinal LIMIT ?`,
      [workspaceId, job, after?.sequence ?? -1, after?.ordinal ?? -1, limit],
      mapChange
    );
  }

  async listValueChangesByJobAtTarget(
    workspaceId: string,
    job: string,
    entityId: string,
    targetKey: string
  ) {
    return this.all(
      `SELECT e.*, c.sequence
       FROM entity_change e CROSS JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND e.entity_id = ? AND e.kind = 'value'
         AND e.target_key = ? AND c.job = ?
       ORDER BY c.sequence, e.ordinal`,
      [workspaceId, entityId, targetKey, job],
      mapChange
    );
  }

  async listChangesBetween(
    workspaceId: string,
    entityId: string,
    after: number,
    upTo: number,
    altLocales: 'all' | readonly string[] = 'all'
  ) {
    const { clause, params } = altVisibility(altLocales);
    return this.all(
      `SELECT e.*, c.sequence
       FROM entity_change e JOIN change_set c ON c.id = e.change_set_id
       WHERE e.workspace_id = ? AND e.entity_id = ? AND c.sequence > ? AND c.sequence <= ? ${clause}
       ORDER BY c.sequence, e.ordinal`,
      [workspaceId, entityId, after, upTo, ...params],
      mapChange
    );
  }
}
