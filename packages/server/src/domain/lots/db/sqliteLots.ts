import type { LotKind } from '@hyllahq/api-types/lotsContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  LotDb,
  LotFilter,
  LotIdentifierDb,
  LotsDatabase,
  LotValueDb,
  LotStatus
} from './lotsDatabase';

export const toLot = (row: Record<string, unknown>): LotDb => ({
  id: row['id'] as string,
  workspace_id: row['workspace_id'] as string,
  kind: row['kind'] as LotKind,
  entity_id: row['entity_id'] as string,
  code: row['code'] as string,
  parent_lot_id: (row['parent_lot_id'] as string | null) ?? null,
  status: row['status'] as LotStatus,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

export class SqliteLotsDatabase extends SqliteDatabaseBase implements LotsDatabase {
  async listKindGroups(workspaceId: string) {
    const rows = this.all(
      'SELECT kind, group_id FROM lot_kind_group WHERE workspace_id = ? ORDER BY kind, sort_order',
      [workspaceId],
      row => ({ kind: row['kind'] as LotKind, group_id: row['group_id'] as string })
    );
    const kinds = [...new Set(rows.map(row => row.kind))];
    return kinds.map(kind => ({
      kind,
      group_ids: rows.filter(row => row.kind === kind).map(row => row.group_id)
    }));
  }

  async setKindGroups(workspaceId: string, kind: LotKind, groupIds: string[]) {
    this.run('DELETE FROM lot_kind_group WHERE workspace_id = ? AND kind = ?', [workspaceId, kind]);
    groupIds.forEach((groupId, index) => {
      this.run(
        'INSERT INTO lot_kind_group (workspace_id, kind, group_id, sort_order) VALUES (?, ?, ?, ?)',
        [workspaceId, kind, groupId, index]
      );
    });
  }

  async listKindAttributeIds(workspaceId: string, kind: LotKind) {
    return this.all(
      `SELECT DISTINCT m.attribute_id FROM lot_kind_group g
       JOIN attribute_group_member m
         ON m.workspace_id = g.workspace_id AND m.group_id = g.group_id
       WHERE g.workspace_id = ? AND g.kind = ?`,
      [workspaceId, kind],
      row => row['attribute_id'] as string
    );
  }

  async list(workspaceId: string, filter: LotFilter) {
    const where = ['workspace_id = ?'];
    const params: unknown[] = [workspaceId];
    const add = (condition: string, value: unknown) => {
      if (value === undefined) return;
      where.push(condition);
      params.push(value);
    };
    add('entity_id = ?', filter.entity_id);
    add('kind = ?', filter.kind);
    add('code = ?', filter.code);
    add('status = ?', filter.status);
    add('id > ?', filter.after);
    return this.all(
      `SELECT * FROM lot WHERE ${where.join(' AND ')} ORDER BY id LIMIT ?`,
      [...params, filter.limit],
      toLot
    );
  }

  async getLot(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM lot WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      toLot
    );
  }

  async findByCode(workspaceId: string, entityId: string, kind: LotKind, code: string) {
    return this.get(
      'SELECT * FROM lot WHERE workspace_id = ? AND entity_id = ? AND kind = ? AND code = ?',
      [workspaceId, entityId, kind, code],
      toLot
    );
  }

  async findByIdentifier(workspaceId: string, system: string, id: string) {
    return this.get(
      `SELECT l.* FROM lot_identifier i
       JOIN lot l ON l.workspace_id = i.workspace_id AND l.id = i.lot_id
       WHERE i.workspace_id = ? AND i.system = ? AND i.id = ?`,
      [workspaceId, system, id],
      toLot
    );
  }

  async countForEntity(workspaceId: string, entityId: string) {
    const counts: Record<LotKind, number> = { batch: 0, serial: 0 };
    this.all(
      `SELECT kind, COUNT(*) AS n FROM lot WHERE workspace_id = ? AND entity_id = ? GROUP BY kind`,
      [workspaceId, entityId],
      row => {
        counts[row['kind'] as LotKind] = row['n'] as number;
      }
    );
    return counts;
  }

  async hasChildren(workspaceId: string, id: string) {
    return (
      this.get(
        'SELECT 1 AS n FROM lot WHERE workspace_id = ? AND parent_lot_id = ? LIMIT 1',
        [workspaceId, id],
        row => row
      ) !== null
    );
  }

  async createLot(lot: LotDb) {
    this.run(
      `INSERT INTO lot (id, workspace_id, kind, entity_id, code, parent_lot_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        lot.id,
        lot.workspace_id,
        lot.kind,
        lot.entity_id,
        lot.code,
        lot.parent_lot_id,
        lot.status,
        lot.created_at.toISOString(),
        lot.updated_at.toISOString()
      ]
    );
  }

  async updateStatus(workspaceId: string, id: string, status: LotStatus, updatedAt: Date) {
    this.run('UPDATE lot SET status = ?, updated_at = ? WHERE workspace_id = ? AND id = ?', [
      status,
      updatedAt.toISOString(),
      workspaceId,
      id
    ]);
  }

  async deleteLot(workspaceId: string, id: string) {
    this.run('DELETE FROM lot_value WHERE workspace_id = ? AND lot_id = ?', [workspaceId, id]);
    this.run('DELETE FROM lot_identifier WHERE workspace_id = ? AND lot_id = ?', [workspaceId, id]);
    return (
      this.run('DELETE FROM lot WHERE workspace_id = ? AND id = ?', [workspaceId, id]).changes === 1
    );
  }

  async listValues(workspaceId: string, lotIds: readonly string[]) {
    return this.all(
      `SELECT * FROM lot_value WHERE workspace_id = ? AND lot_id IN (SELECT value FROM json_each(?))
       ORDER BY lot_id, attribute_id, locale, channel`,
      [workspaceId, JSON.stringify(lotIds)],
      (row): LotValueDb => ({
        lot_id: row['lot_id'] as string,
        attribute_id: row['attribute_id'] as string,
        locale: row['locale'] as string,
        channel: row['channel'] as string,
        value: JSON.parse(row['value'] as string),
        number: (row['number'] as number | null) ?? null
      })
    );
  }

  async latestValueUpdate(workspaceId: string, lotIds: readonly string[]) {
    if (lotIds.length === 0) return null;
    return (
      this.get(
        `SELECT MAX(updated_at) AS at FROM lot_value
         WHERE workspace_id = ? AND lot_id IN (${lotIds.map(() => '?').join(', ')})`,
        [workspaceId, ...lotIds],
        row => ({ at: row['at'] === null ? null : new Date(row['at'] as string) })
      )?.at ?? null
    );
  }

  async setValue(workspaceId: string, value: LotValueDb, updatedAt: Date) {
    this.run(
      `INSERT INTO lot_value (workspace_id, lot_id, attribute_id, locale, channel, value, number, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, lot_id, attribute_id, locale, channel)
       DO UPDATE SET value = excluded.value, number = excluded.number, updated_at = excluded.updated_at`,
      [
        workspaceId,
        value.lot_id,
        value.attribute_id,
        value.locale,
        value.channel,
        JSON.stringify(value.value),
        value.number,
        updatedAt.toISOString()
      ]
    );
  }

  async removeValue(
    workspaceId: string,
    lotId: string,
    attributeId: string,
    locale: string,
    channel: string
  ) {
    this.run(
      `DELETE FROM lot_value
       WHERE workspace_id = ? AND lot_id = ? AND attribute_id = ? AND locale = ? AND channel = ?`,
      [workspaceId, lotId, attributeId, locale, channel]
    );
  }

  async listIdentifiers(workspaceId: string, lotIds: readonly string[]) {
    return this.all(
      `SELECT lot_id, system, id FROM lot_identifier
       WHERE workspace_id = ? AND lot_id IN (SELECT value FROM json_each(?))
       ORDER BY lot_id, system, id`,
      [workspaceId, JSON.stringify(lotIds)],
      (row): LotIdentifierDb => ({
        lot_id: row['lot_id'] as string,
        system: row['system'] as string,
        id: row['id'] as string
      })
    );
  }

  async addIdentifier(workspaceId: string, identifier: LotIdentifierDb) {
    this.run('INSERT INTO lot_identifier (workspace_id, system, id, lot_id) VALUES (?, ?, ?, ?)', [
      workspaceId,
      identifier.system,
      identifier.id,
      identifier.lot_id
    ]);
  }
}
