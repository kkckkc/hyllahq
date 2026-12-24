import type { LotKind } from '@hyllahq/api-types/lotsContract';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  LotDb,
  LotFilter,
  LotIdentifierDb,
  LotsDatabase,
  LotStatus,
  LotValueDb
} from './lotsDatabase';

export class PostgresLotsDatabase extends PostgresDatabaseBase implements LotsDatabase {
  async listKindGroups(workspaceId: string) {
    const rows = await this.sql<{ kind: LotKind; group_id: string }[]>`
      SELECT kind, group_id FROM lot_kind_group
      WHERE workspace_id = ${workspaceId} ORDER BY kind, sort_order
    `.catch(normalizePostgresError);
    const kinds = [...new Set(rows.map(row => row.kind))];
    return kinds.map(kind => ({
      kind,
      group_ids: rows.filter(row => row.kind === kind).map(row => row.group_id)
    }));
  }

  async setKindGroups(workspaceId: string, kind: LotKind, groupIds: string[]) {
    await this.sql`
      DELETE FROM lot_kind_group WHERE workspace_id = ${workspaceId} AND kind = ${kind}
    `.catch(normalizePostgresError);
    for (const [index, groupId] of groupIds.entries()) {
      await this.sql`
        INSERT INTO lot_kind_group (workspace_id, kind, group_id, sort_order)
        VALUES (${workspaceId}, ${kind}, ${groupId}, ${index})
      `.catch(normalizePostgresError);
    }
  }

  async listKindAttributeIds(workspaceId: string, kind: LotKind) {
    const rows = await this.sql<{ attribute_id: string }[]>`
      SELECT DISTINCT m.attribute_id FROM lot_kind_group g
      JOIN attribute_group_member m
        ON m.workspace_id = g.workspace_id AND m.group_id = g.group_id
      WHERE g.workspace_id = ${workspaceId} AND g.kind = ${kind}
    `.catch(normalizePostgresError);
    return rows.map(row => row.attribute_id);
  }

  async list(workspaceId: string, filter: LotFilter) {
    return await this.sql<LotDb[]>`
      SELECT * FROM lot
      WHERE workspace_id = ${workspaceId}
        ${filter.entity_id === undefined ? this.sql`` : this.sql`AND entity_id = ${filter.entity_id}`}
        ${filter.kind === undefined ? this.sql`` : this.sql`AND kind = ${filter.kind}`}
        ${filter.code === undefined ? this.sql`` : this.sql`AND code = ${filter.code}`}
        ${filter.status === undefined ? this.sql`` : this.sql`AND status = ${filter.status}`}
        ${filter.after === undefined ? this.sql`` : this.sql`AND id > ${filter.after}`}
      ORDER BY id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
  }

  async getLot(workspaceId: string, id: string) {
    const rows = await this.sql<LotDb[]>`
      SELECT * FROM lot WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async findByCode(workspaceId: string, entityId: string, kind: LotKind, code: string) {
    const rows = await this.sql<LotDb[]>`
      SELECT * FROM lot
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} AND kind = ${kind}
        AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async findByIdentifier(workspaceId: string, system: string, id: string) {
    const rows = await this.sql<LotDb[]>`
      SELECT l.* FROM lot_identifier i
      JOIN lot l ON l.workspace_id = i.workspace_id AND l.id = i.lot_id
      WHERE i.workspace_id = ${workspaceId} AND i.system = ${system} AND i.id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async countForEntity(workspaceId: string, entityId: string) {
    const rows = await this.sql<{ kind: LotKind; n: string }[]>`
      SELECT kind, COUNT(*) AS n FROM lot
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} GROUP BY kind
    `.catch(normalizePostgresError);
    const counts: Record<LotKind, number> = { batch: 0, serial: 0 };
    for (const row of rows) counts[row.kind] = Number(row.n);
    return counts;
  }

  async hasChildren(workspaceId: string, id: string) {
    const rows = await this.sql`
      SELECT 1 FROM lot WHERE workspace_id = ${workspaceId} AND parent_lot_id = ${id} LIMIT 1
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async createLot(lot: LotDb) {
    await this.sql`
      INSERT INTO lot (id, workspace_id, kind, entity_id, code, parent_lot_id, status, created_at, updated_at)
      VALUES (${lot.id}, ${lot.workspace_id}, ${lot.kind}, ${lot.entity_id}, ${lot.code},
        ${lot.parent_lot_id}, ${lot.status}, ${lot.created_at}, ${lot.updated_at})
    `.catch(normalizePostgresError);
  }

  async updateStatus(workspaceId: string, id: string, status: LotStatus, updatedAt: Date) {
    await this.sql`
      UPDATE lot SET status = ${status}, updated_at = ${updatedAt}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async deleteLot(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM lot_value WHERE workspace_id = ${workspaceId} AND lot_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM lot_identifier WHERE workspace_id = ${workspaceId} AND lot_id = ${id}
    `.catch(normalizePostgresError);
    const rows = await this.sql`
      DELETE FROM lot WHERE workspace_id = ${workspaceId} AND id = ${id} RETURNING id
    `.catch(normalizePostgresError);
    return rows.length === 1;
  }

  async listValues(workspaceId: string, lotIds: readonly string[]) {
    return await this.sql<LotValueDb[]>`
      SELECT lot_id, attribute_id, locale, channel, value, number FROM lot_value
      WHERE workspace_id = ${workspaceId} AND lot_id = ANY(${[...lotIds]})
      ORDER BY lot_id, attribute_id, locale, channel
    `.catch(normalizePostgresError);
  }

  async latestValueUpdate(workspaceId: string, lotIds: readonly string[]) {
    if (lotIds.length === 0) return null;
    const rows = await this.sql<{ at: Date | null }[]>`
      SELECT MAX(updated_at) AS at FROM lot_value
      WHERE workspace_id = ${workspaceId} AND lot_id IN ${this.sql([...lotIds])}
    `.catch(normalizePostgresError);
    return rows[0]?.at ?? null;
  }

  async setValue(workspaceId: string, value: LotValueDb, updatedAt: Date) {
    await this.sql`
      INSERT INTO lot_value (workspace_id, lot_id, attribute_id, locale, channel, value, number, updated_at)
      VALUES (${workspaceId}, ${value.lot_id}, ${value.attribute_id}, ${value.locale},
        ${value.channel}, ${this.sql.json(value.value as never)}, ${value.number}, ${updatedAt})
      ON CONFLICT (workspace_id, lot_id, attribute_id, locale, channel)
      DO UPDATE SET value = EXCLUDED.value, number = EXCLUDED.number, updated_at = EXCLUDED.updated_at
    `.catch(normalizePostgresError);
  }

  async removeValue(
    workspaceId: string,
    lotId: string,
    attributeId: string,
    locale: string,
    channel: string
  ) {
    await this.sql`
      DELETE FROM lot_value
      WHERE workspace_id = ${workspaceId} AND lot_id = ${lotId} AND attribute_id = ${attributeId}
        AND locale = ${locale} AND channel = ${channel}
    `.catch(normalizePostgresError);
  }

  async listIdentifiers(workspaceId: string, lotIds: readonly string[]) {
    return await this.sql<LotIdentifierDb[]>`
      SELECT lot_id, system, id FROM lot_identifier
      WHERE workspace_id = ${workspaceId} AND lot_id = ANY(${[...lotIds]})
      ORDER BY lot_id, system, id
    `.catch(normalizePostgresError);
  }

  async addIdentifier(workspaceId: string, identifier: LotIdentifierDb) {
    await this.sql`
      INSERT INTO lot_identifier (workspace_id, system, id, lot_id)
      VALUES (${workspaceId}, ${identifier.system}, ${identifier.id}, ${identifier.lot_id})
    `.catch(normalizePostgresError);
  }
}
