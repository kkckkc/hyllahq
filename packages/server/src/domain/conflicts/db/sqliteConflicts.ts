import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ConflictAddress,
  ConflictDb,
  ConflictFilter,
  ConflictsDatabase
} from './conflictsDatabase';

const mapConflict = (row: Record<string, unknown>): ConflictDb => ({
  ...(row as ConflictDb),
  manual_value: JSON.parse(row['manual_value'] as string),
  upstream_value: JSON.parse(row['upstream_value'] as string),
  resolved_at: row['resolved_at'] == null ? null : new Date(row['resolved_at'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const ADDRESS_WHERE = `workspace_id = ? AND entity_id = ? AND attribute_id = ? AND locale = ?
  AND catalog = ? AND channel = ?`;

const addressParams = (address: ConflictAddress) => [
  address.workspace_id,
  address.entity_id,
  address.attribute_id,
  address.locale,
  address.catalog,
  address.channel
];

export class SqliteConflictsDatabase extends SqliteDatabaseBase implements ConflictsDatabase {
  async upsertOpen(conflict: ConflictDb) {
    const open = this.get(
      `SELECT * FROM value_conflict WHERE ${ADDRESS_WHERE} AND source = ? AND status = 'open'`,
      [...addressParams(conflict), conflict.source],
      mapConflict
    );
    if (open) {
      this.run(
        `UPDATE value_conflict SET manual_value = ?, upstream_value = ?, job = ?, updated_at = ?
         WHERE id = ?`,
        [
          JSON.stringify(conflict.manual_value),
          JSON.stringify(conflict.upstream_value),
          conflict.job,
          conflict.updated_at.toISOString(),
          open.id
        ]
      );
      return {
        ...open,
        manual_value: conflict.manual_value,
        upstream_value: conflict.upstream_value,
        job: conflict.job,
        updated_at: conflict.updated_at
      };
    }
    this.run(
      `INSERT INTO value_conflict (id, workspace_id, entity_id, attribute_id, locale, catalog, channel,
         source, manual_value, upstream_value, job, status, resolved_by, resolved_at, created_at,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`,
      [
        conflict.id,
        ...addressParams(conflict),
        conflict.source,
        JSON.stringify(conflict.manual_value),
        JSON.stringify(conflict.upstream_value),
        conflict.job,
        conflict.created_at.toISOString(),
        conflict.updated_at.toISOString()
      ]
    );
    return {
      ...conflict,
      status: 'open' as const,
      resolved_by: null,
      resolved_at: null
    };
  }

  async listOpenAt(address: ConflictAddress) {
    return this.all(
      `SELECT * FROM value_conflict WHERE ${ADDRESS_WHERE} AND status = 'open' ORDER BY source`,
      addressParams(address),
      mapConflict
    );
  }

  async listOpenForEntities(workspaceId: string, entityIds: string[]) {
    if (entityIds.length === 0) return [];
    const marks = entityIds.map(() => '?').join(', ');
    return this.all(
      `SELECT * FROM value_conflict
       WHERE workspace_id = ? AND status = 'open' AND entity_id IN (${marks})`,
      [workspaceId, ...entityIds],
      mapConflict
    );
  }

  async getConflict(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM value_conflict WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapConflict
    );
  }

  async listConflicts(workspaceId: string, filter: ConflictFilter) {
    const conditions = ['workspace_id = ?', 'status = ?'];
    const params: unknown[] = [workspaceId, filter.status];
    for (const field of ['entity_id', 'attribute_id', 'source', 'job'] as const) {
      const value = filter[field];
      if (value !== undefined) {
        conditions.push(`${field} = ?`);
        params.push(value);
      }
    }
    return this.all(
      `SELECT * FROM value_conflict WHERE ${conditions.join(' AND ')}
       ORDER BY updated_at DESC, id`,
      params,
      mapConflict
    );
  }

  async closeConflict(
    workspaceId: string,
    id: string,
    status: Exclude<ConflictDb['status'], 'open'>,
    resolvedBy: string | null,
    at: Date,
    expectedUpdatedAt?: Date
  ) {
    return (
      this.run(
        `UPDATE value_conflict SET status = ?, resolved_by = ?, resolved_at = ?, updated_at = ?
         WHERE workspace_id = ? AND id = ? AND status = 'open'
         ${expectedUpdatedAt ? 'AND updated_at = ?' : ''}`,
        [
          status,
          resolvedBy,
          at.toISOString(),
          at.toISOString(),
          workspaceId,
          id,
          ...(expectedUpdatedAt ? [expectedUpdatedAt.toISOString()] : [])
        ]
      ).changes === 1
    );
  }
}
