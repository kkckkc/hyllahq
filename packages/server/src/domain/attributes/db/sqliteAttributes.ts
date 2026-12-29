import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  AttributeDb,
  AttributeDbUpdate,
  AttributeGroupDb,
  AttributeGroupDbUpdate,
  AttributeMembershipDb,
  AttributesDatabase,
  NewAttributeDb,
  NewAttributeGroupDb,
  ScopeDb
} from './attributesDatabase';

const mapAttribute = (row: Record<string, unknown>): AttributeDb => ({
  ...(row as AttributeDb),
  labels: JSON.parse(row['labels'] as string),
  config: JSON.parse(row['config'] as string),
  sources: JSON.parse(row['sources'] as string),
  localizable: row['localizable'] === 1,
  scopable: row['scopable'] === 1,
  key_attribute: row['key_attribute'] === 1,
  overridable: row['overridable'] === 1,
  archived: row['archived'] === 1,
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapGroup = (row: Record<string, unknown>): AttributeGroupDb => ({
  ...(row as AttributeGroupDb),
  labels: JSON.parse(row['labels'] as string),
  sources: row['sources'] === null ? null : JSON.parse(row['sources'] as string),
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

  async getAttributeForUpdate(workspaceId: string, id: string) {
    // The surrounding BEGIN IMMEDIATE transaction already reserves the database for writing.
    return this.getAttribute(workspaceId, id);
  }

  async nextAttributeSortOrder(workspaceId: string) {
    const row = this.get<{ next: number }>(
      'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute WHERE workspace_id = ?',
      [workspaceId]
    );
    return row?.next ?? 0;
  }

  async createAttribute(attribute: NewAttributeDb) {
    this.run(
      `INSERT INTO attribute (id, workspace_id, code, label, labels, description, type, config,
         sort_order, archived, localizable, scopable, key_attribute, overridable,
         sources, scope_kind, scope_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        attribute.id,
        attribute.workspace_id,
        attribute.code,
        attribute.label,
        JSON.stringify(attribute.labels ?? {}),
        attribute.description,
        attribute.type,
        JSON.stringify(attribute.config),
        attribute.sort_order,
        attribute.archived ? 1 : 0,
        attribute.localizable ? 1 : 0,
        attribute.scopable ? 1 : 0,
        attribute.key_attribute ? 1 : 0,
        attribute.overridable ? 1 : 0,
        JSON.stringify(attribute.sources),
        attribute.scope_kind,
        attribute.scope_id,
        attribute.created_at.toISOString(),
        attribute.updated_at.toISOString()
      ]
    );
  }

  async setAttributeType(
    workspaceId: string,
    id: string,
    type: string,
    config: Record<string, unknown>,
    updatedAt: Date
  ) {
    const result = this.run(
      'UPDATE attribute SET type = ?, config = ?, updated_at = ? WHERE workspace_id = ? AND id = ?',
      [type, JSON.stringify(config), updatedAt.toISOString(), workspaceId, id]
    );
    return result.changes === 1;
  }

  async updateAttribute(update: AttributeDbUpdate) {
    const result = this.run(
      `UPDATE attribute SET label = ?, labels = COALESCE(?, labels), description = ?, config = ?, sort_order = ?,
         archived = ?, localizable = ?, scopable = ?, key_attribute = ?,
         overridable = ?, sources = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.labels === undefined ? null : JSON.stringify(update.labels),
        update.description,
        JSON.stringify(update.config),
        update.sort_order,
        update.archived ? 1 : 0,
        update.localizable ? 1 : 0,
        update.scopable ? 1 : 0,
        update.key_attribute ? 1 : 0,
        update.overridable ? 1 : 0,
        JSON.stringify(update.sources),
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async setAttributeSortOrder(workspaceId: string, id: string, sortOrder: number, updatedAt: Date) {
    const result = this.run(
      'UPDATE attribute SET sort_order = ?, updated_at = ? WHERE workspace_id = ? AND id = ?',
      [sortOrder, updatedAt.toISOString(), workspaceId, id]
    );
    return result.changes === 1;
  }

  async listMemberships(workspaceId: string) {
    return this.all<AttributeMembershipDb>(
      `SELECT m.attribute_id, m.group_id FROM attribute_group_member m
       JOIN attribute_group g ON g.workspace_id = m.workspace_id AND g.id = m.group_id
       WHERE m.workspace_id = ? ORDER BY g.sort_order, g.code`,
      [workspaceId],
      row => row as AttributeMembershipDb
    );
  }

  async setAttributeGroups(workspaceId: string, attributeId: string, groupIds: string[]) {
    this.run('DELETE FROM attribute_group_member WHERE workspace_id = ? AND attribute_id = ?', [
      workspaceId,
      attributeId
    ]);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      this.run(
        `INSERT INTO attribute_group_member (workspace_id, group_id, attribute_id, sort_order)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, groupId, attributeId, index]
      );
    }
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

  async createGroup(group: NewAttributeGroupDb) {
    this.run(
      `INSERT INTO attribute_group (id, workspace_id, code, label, labels, sort_order, scope_kind,
         scope_id, sources, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        group.id,
        group.workspace_id,
        group.code,
        group.label,
        JSON.stringify(group.labels ?? {}),
        group.sort_order,
        group.scope_kind,
        group.scope_id,
        group.sources === null ? null : JSON.stringify(group.sources),
        group.created_at.toISOString(),
        group.updated_at.toISOString()
      ]
    );
  }

  async updateGroup(update: AttributeGroupDbUpdate) {
    const result = this.run(
      `UPDATE attribute_group SET label = ?, labels = COALESCE(?, labels), sort_order = ?, sources = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.labels === undefined ? null : JSON.stringify(update.labels),
        update.sort_order,
        update.sources === null ? null : JSON.stringify(update.sources),
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async deleteGroup(workspaceId: string, id: string) {
    this.run('DELETE FROM attribute_group_member WHERE workspace_id = ? AND group_id = ?', [
      workspaceId,
      id
    ]);
    const result = this.run('DELETE FROM attribute_group WHERE workspace_id = ? AND id = ?', [
      workspaceId,
      id
    ]);
    return result.changes === 1;
  }

  async setAttributeScope(workspaceId: string, id: string, scope: ScopeDb, updatedAt: Date) {
    const result = this.run(
      `UPDATE attribute SET scope_kind = ?, scope_id = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [scope.scope_kind, scope.scope_id, updatedAt.toISOString(), workspaceId, id]
    );
    return result.changes === 1;
  }

  async setGroupScope(workspaceId: string, id: string, scope: ScopeDb, updatedAt: Date) {
    const result = this.run(
      `UPDATE attribute_group SET scope_kind = ?, scope_id = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [scope.scope_kind, scope.scope_id, updatedAt.toISOString(), workspaceId, id]
    );
    return result.changes === 1;
  }
}
