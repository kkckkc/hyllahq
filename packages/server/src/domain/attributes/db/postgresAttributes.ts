import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

export class PostgresAttributesDatabase extends PostgresDatabaseBase implements AttributesDatabase {
  /**
   * An attribute's policy as JSONB. A policy that inherits is the JSON literal null, which
   * `sql.json` would send as SQL NULL.
   */
  private jsonSources(sources: string[] | null) {
    return this.sql`${JSON.stringify(sources)}::text::jsonb`;
  }

  async listAttributes(workspaceId: string, includeArchived: boolean) {
    return await this.sql<AttributeDb[]>`
      SELECT * FROM attribute
      WHERE workspace_id = ${workspaceId} AND (${includeArchived} OR NOT archived)
      ORDER BY sort_order, code
    `.catch(normalizePostgresError);
  }

  async getAttribute(workspaceId: string, id: string) {
    const rows = await this.sql<AttributeDb[]>`
      SELECT * FROM attribute WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getAttributeForUpdate(workspaceId: string, id: string) {
    const rows = await this.sql<AttributeDb[]>`
      SELECT * FROM attribute WHERE workspace_id = ${workspaceId} AND id = ${id}
      FOR NO KEY UPDATE
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async nextAttributeSortOrder(workspaceId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createAttribute(attribute: NewAttributeDb) {
    const { config, labels, sources, ...rest } = attribute;
    await this.sql`
      INSERT INTO attribute ${this.sql({
        ...rest,
        labels: this.sql.json(labels ?? {}),
        config: this.sql.json(config as postgres.JSONValue),
        sources: this.jsonSources(sources)
      })}
    `.catch(normalizePostgresError);
  }

  async setAttributeType(
    workspaceId: string,
    id: string,
    type: string,
    config: Record<string, unknown>,
    updatedAt: Date
  ) {
    const result = await this.sql`
      UPDATE attribute SET type = ${type}, config = ${this.sql.json(config as postgres.JSONValue)},
        updated_at = ${updatedAt}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async updateAttribute(update: AttributeDbUpdate) {
    const result = await this.sql`
      UPDATE attribute SET label = ${update.label},
        labels = COALESCE(${update.labels ? this.sql.json(update.labels) : null}::jsonb, labels),
        description = ${update.description},
        config = ${this.sql.json(update.config as postgres.JSONValue)},
        sort_order = ${update.sort_order},
        archived = ${update.archived}, localizable = ${update.localizable},
        scopable = ${update.scopable}, key_attribute = ${update.key_attribute},
        overridable = ${update.overridable}, sources = ${this.jsonSources(update.sources)},
        updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async setAttributeSortOrder(workspaceId: string, id: string, sortOrder: number, updatedAt: Date) {
    const result = await this.sql`
      UPDATE attribute SET sort_order = ${sortOrder}, updated_at = ${updatedAt}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listMemberships(workspaceId: string) {
    return await this.sql<AttributeMembershipDb[]>`
      SELECT m.attribute_id, m.group_id FROM attribute_group_member m
      JOIN attribute_group g ON g.workspace_id = m.workspace_id AND g.id = m.group_id
      WHERE m.workspace_id = ${workspaceId} ORDER BY g.sort_order, g.code
    `.catch(normalizePostgresError);
  }

  async setAttributeGroups(workspaceId: string, attributeId: string, groupIds: string[]) {
    await this.sql`
      DELETE FROM attribute_group_member
      WHERE workspace_id = ${workspaceId} AND attribute_id = ${attributeId}
    `.catch(normalizePostgresError);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      await this.sql`
        INSERT INTO attribute_group_member (workspace_id, group_id, attribute_id, sort_order)
        VALUES (${workspaceId}, ${groupId}, ${attributeId}, ${index})
      `.catch(normalizePostgresError);
    }
  }

  async listGroups(workspaceId: string) {
    return await this.sql<AttributeGroupDb[]>`
      SELECT * FROM attribute_group WHERE workspace_id = ${workspaceId}
      ORDER BY sort_order, code
    `.catch(normalizePostgresError);
  }

  async getGroup(workspaceId: string, id: string) {
    const rows = await this.sql<AttributeGroupDb[]>`
      SELECT * FROM attribute_group WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async nextGroupSortOrder(workspaceId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute_group
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createGroup(group: NewAttributeGroupDb) {
    const { labels, sources, ...rest } = group;
    await this.sql`
      INSERT INTO attribute_group ${this.sql({
        ...rest,
        labels: this.sql.json(labels ?? {}),
        sources: sources === null ? null : this.sql.json(sources)
      })}
    `.catch(normalizePostgresError);
  }

  async updateGroup(update: AttributeGroupDbUpdate) {
    const sources = update.sources === null ? null : this.sql.json(update.sources);
    const result = await this.sql`
      UPDATE attribute_group SET label = ${update.label},
        labels = COALESCE(${update.labels ? this.sql.json(update.labels) : null}::jsonb, labels),
        sort_order = ${update.sort_order},
        sources = ${sources}, updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteGroup(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM attribute_group_member WHERE workspace_id = ${workspaceId} AND group_id = ${id}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM attribute_group WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async setAttributeScope(workspaceId: string, id: string, scope: ScopeDb, updatedAt: Date) {
    const result = await this.sql`
      UPDATE attribute SET scope_kind = ${scope.scope_kind}, scope_id = ${scope.scope_id},
        updated_at = ${updatedAt}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async setGroupScope(workspaceId: string, id: string, scope: ScopeDb, updatedAt: Date) {
    const result = await this.sql`
      UPDATE attribute_group SET scope_kind = ${scope.scope_kind}, scope_id = ${scope.scope_id},
        updated_at = ${updatedAt}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
