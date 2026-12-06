import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  EntitiesDatabase,
  EntityDb,
  EntityFilter,
  EntityTypeDb,
  FamilyDb,
  GroupLinkDb
} from './entitiesDatabase';

const dates = (row: Record<string, unknown>) => ({
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapEntityType = (row: Record<string, unknown>): EntityTypeDb => ({
  ...(row as EntityTypeDb),
  ...dates(row)
});

const mapFamily = (row: Record<string, unknown>): FamilyDb => ({
  ...(row as FamilyDb),
  is_default: row['is_default'] === 1,
  ...dates(row)
});

const mapEntity = (row: Record<string, unknown>): EntityDb => ({
  ...(row as EntityDb),
  ...dates(row)
});

const mapLink = (row: Record<string, unknown>) => row as GroupLinkDb;

export class SqliteEntitiesDatabase extends SqliteDatabaseBase implements EntitiesDatabase {
  async listEntityTypes(workspaceId: string) {
    return this.all(
      'SELECT * FROM entity_type WHERE workspace_id = ? ORDER BY sort_order, code',
      [workspaceId],
      mapEntityType
    );
  }

  async getEntityType(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM entity_type WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapEntityType
    );
  }

  async getEntityTypeByCode(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM entity_type WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapEntityType
    );
  }

  async nextEntityTypeSortOrder(workspaceId: string) {
    const row = this.get<{ next: number }>(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM entity_type WHERE workspace_id = ?',
      [workspaceId]
    );
    return row?.next ?? 0;
  }

  async createEntityType(entityType: EntityTypeDb) {
    this.run(
      `INSERT INTO entity_type (id, workspace_id, code, label, plugin, sort_order, created_at,
         updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entityType.id,
        entityType.workspace_id,
        entityType.code,
        entityType.label,
        entityType.plugin,
        entityType.sort_order,
        entityType.created_at.toISOString(),
        entityType.updated_at.toISOString()
      ]
    );
  }

  async updateEntityType(
    update: Pick<EntityTypeDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = this.run(
      `UPDATE entity_type SET label = ?, sort_order = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.sort_order,
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async listEntityTypeGroups(workspaceId: string) {
    return this.all(
      `SELECT l.entity_type_id AS owner_id, l.group_id FROM entity_type_group l
       WHERE l.workspace_id = ? ORDER BY l.sort_order`,
      [workspaceId],
      mapLink
    );
  }

  async setEntityTypeGroups(workspaceId: string, entityTypeId: string, groupIds: string[]) {
    this.run('DELETE FROM entity_type_group WHERE workspace_id = ? AND entity_type_id = ?', [
      workspaceId,
      entityTypeId
    ]);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      this.run(
        `INSERT INTO entity_type_group (workspace_id, entity_type_id, group_id, sort_order)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, entityTypeId, groupId, index]
      );
    }
  }

  async listFamilies(workspaceId: string, entityTypeId?: string) {
    return this.all(
      `SELECT * FROM family WHERE workspace_id = ? ${entityTypeId === undefined ? '' : 'AND entity_type_id = ?'}
       ORDER BY is_default DESC, sort_order, code`,
      entityTypeId === undefined ? [workspaceId] : [workspaceId, entityTypeId],
      mapFamily
    );
  }

  async getFamily(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM family WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapFamily
    );
  }

  async getDefaultFamily(workspaceId: string, entityTypeId: string) {
    return this.get(
      'SELECT * FROM family WHERE workspace_id = ? AND entity_type_id = ? AND is_default = 1',
      [workspaceId, entityTypeId],
      mapFamily
    );
  }

  async nextFamilySortOrder(workspaceId: string, entityTypeId: string) {
    const row = this.get<{ next: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM family
       WHERE workspace_id = ? AND entity_type_id = ?`,
      [workspaceId, entityTypeId]
    );
    return row?.next ?? 0;
  }

  async createFamily(family: FamilyDb) {
    this.run(
      `INSERT INTO family (id, workspace_id, entity_type_id, code, label, is_default, sort_order,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        family.id,
        family.workspace_id,
        family.entity_type_id,
        family.code,
        family.label,
        family.is_default ? 1 : 0,
        family.sort_order,
        family.created_at.toISOString(),
        family.updated_at.toISOString()
      ]
    );
  }

  async updateFamily(
    update: Pick<FamilyDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = this.run(
      `UPDATE family SET label = ?, sort_order = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.sort_order,
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async deleteFamily(workspaceId: string, id: string) {
    this.run('DELETE FROM family_group WHERE workspace_id = ? AND family_id = ?', [
      workspaceId,
      id
    ]);
    const result = this.run('DELETE FROM family WHERE workspace_id = ? AND id = ?', [
      workspaceId,
      id
    ]);
    return result.changes === 1;
  }

  async listFamilyGroups(workspaceId: string) {
    return this.all(
      `SELECT family_id AS owner_id, group_id FROM family_group
       WHERE workspace_id = ? ORDER BY sort_order`,
      [workspaceId],
      mapLink
    );
  }

  async setFamilyGroups(workspaceId: string, familyId: string, groupIds: string[]) {
    this.run('DELETE FROM family_group WHERE workspace_id = ? AND family_id = ?', [
      workspaceId,
      familyId
    ]);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      this.run(
        `INSERT INTO family_group (workspace_id, family_id, group_id, sort_order)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, familyId, groupId, index]
      );
    }
  }

  async listEntities(workspaceId: string, filter: EntityFilter) {
    const conditions = ['workspace_id = ?'];
    const params: unknown[] = [workspaceId];
    for (const column of ['entity_type_id', 'family_id', 'parent_id'] as const) {
      const value = filter[column];
      if (value !== undefined) {
        conditions.push(`${column} = ?`);
        params.push(value);
      }
    }
    return this.all(
      `SELECT * FROM entity WHERE ${conditions.join(' AND ')} ORDER BY created_at, id`,
      params,
      mapEntity
    );
  }

  async getEntity(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM entity WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapEntity
    );
  }

  async createEntity(entity: EntityDb) {
    this.run(
      `INSERT INTO entity (id, workspace_id, entity_type_id, family_id, parent_id,
         variant_definition_id, axis_key, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entity.id,
        entity.workspace_id,
        entity.entity_type_id,
        entity.family_id,
        entity.parent_id,
        entity.variant_definition_id,
        entity.axis_key,
        entity.status,
        entity.created_at.toISOString(),
        entity.updated_at.toISOString()
      ]
    );
  }

  async updateEntity(
    update: Pick<
      EntityDb,
      'id' | 'workspace_id' | 'family_id' | 'status' | 'updated_at' | 'parent_id' | 'axis_key'
    > &
      Partial<Pick<EntityDb, 'variant_definition_id'>>
  ) {
    const result = this.run(
      `UPDATE entity SET family_id = ?, status = ?, updated_at = ?, parent_id = ?, axis_key = ?,
         variant_definition_id = COALESCE(?, variant_definition_id)
       WHERE workspace_id = ? AND id = ?`,
      [
        update.family_id,
        update.status,
        update.updated_at.toISOString(),
        update.parent_id,
        update.axis_key,
        update.variant_definition_id ?? null,
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }
}
