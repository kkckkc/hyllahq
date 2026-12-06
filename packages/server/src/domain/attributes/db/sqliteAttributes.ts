import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AttributeDb,
  AttributeDbUpdate,
  AttributeGroupDb,
  AttributesDatabase
} from './attributesDatabase';

const mapAttribute = (row: Record<string, unknown>): AttributeDb => ({
  ...(row as AttributeDb),
  config: JSON.parse(row['config'] as string),
  archived: row['archived'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapGroup = (row: Record<string, unknown>): AttributeGroupDb => ({
  ...(row as AttributeGroupDb),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

export class SqliteAttributesDatabase extends SqliteDatabaseBase implements AttributesDatabase {
  async listAttributes(workspaceId: string, includeArchived: boolean) {
    return this.all(
      `SELECT * FROM attribute WHERE workspace_id = ? ${includeArchived ? '' : 'AND archived = 0'}
       ORDER BY sort_order, code`,
      [workspaceId],
      mapAttribute
    );
  }

  async getAttribute(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM attribute WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapAttribute
    );
  }

  async nextAttributeSortOrder(workspaceId: string) {
    const row = this.get<{ next: number }>(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute WHERE workspace_id = ?',
      [workspaceId]
    );
    return row?.next ?? 0;
  }

  async createAttribute(attribute: AttributeDb) {
    this.run(
      `INSERT INTO attribute (id, workspace_id, code, label, description, type, config, group_id,
         sort_order, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        attribute.id,
        attribute.workspace_id,
        attribute.code,
        attribute.label,
        attribute.description,
        attribute.type,
        JSON.stringify(attribute.config),
        attribute.group_id,
        attribute.sort_order,
        attribute.archived ? 1 : 0,
        attribute.created_at.toISOString(),
        attribute.updated_at.toISOString()
      ]
    );
  }

  async updateAttribute(update: AttributeDbUpdate) {
    const result = this.run(
      `UPDATE attribute SET label = ?, description = ?, config = ?, group_id = ?, sort_order = ?,
         archived = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.description,
        JSON.stringify(update.config),
        update.group_id,
        update.sort_order,
        update.archived ? 1 : 0,
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async listGroups(workspaceId: string) {
    return this.all(
      'SELECT * FROM attribute_group WHERE workspace_id = ? ORDER BY sort_order, code',
      [workspaceId],
      mapGroup
    );
  }

  async getGroup(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM attribute_group WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapGroup
    );
  }

  async nextGroupSortOrder(workspaceId: string) {
    const row = this.get<{ next: number }>(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute_group WHERE workspace_id = ?',
      [workspaceId]
    );
    return row?.next ?? 0;
  }

  async createGroup(group: AttributeGroupDb) {
    this.run(
      `INSERT INTO attribute_group (id, workspace_id, code, label, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        group.id,
        group.workspace_id,
        group.code,
        group.label,
        group.sort_order,
        group.created_at.toISOString(),
        group.updated_at.toISOString()
      ]
    );
  }

  async updateGroup(
    update: Pick<AttributeGroupDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = this.run(
      `UPDATE attribute_group SET label = ?, sort_order = ?, updated_at = ?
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

  async deleteGroup(workspaceId: string, id: string) {
    this.run('UPDATE attribute SET group_id = NULL WHERE workspace_id = ? AND group_id = ?', [
      workspaceId,
      id
    ]);
    const result = this.run('DELETE FROM attribute_group WHERE workspace_id = ? AND id = ?', [
      workspaceId,
      id
    ]);
    return result.changes === 1;
  }
}
