import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  AttributeDb,
  AttributeDbUpdate,
  AttributeGroupDb,
  AttributesDatabase
} from './attributesDatabase';

export class PostgresAttributesDatabase extends PostgresDatabaseBase implements AttributesDatabase {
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

  async nextAttributeSortOrder(workspaceId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM attribute
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createAttribute(attribute: AttributeDb) {
    const { config, ...rest } = attribute;
    await this.sql`
      INSERT INTO attribute ${this.sql({ ...rest, config: this.sql.json(config as postgres.JSONValue) })}
    `.catch(normalizePostgresError);
  }

  async updateAttribute(update: AttributeDbUpdate) {
    const result = await this.sql`
      UPDATE attribute SET label = ${update.label}, description = ${update.description},
        config = ${this.sql.json(update.config as postgres.JSONValue)},
        group_id = ${update.group_id}, sort_order = ${update.sort_order},
        archived = ${update.archived}, updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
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

  async createGroup(group: AttributeGroupDb) {
    await this.sql`INSERT INTO attribute_group ${this.sql(group)}`.catch(normalizePostgresError);
  }

  async updateGroup(
    update: Pick<AttributeGroupDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = await this.sql`
      UPDATE attribute_group SET label = ${update.label}, sort_order = ${update.sort_order},
        updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteGroup(workspaceId: string, id: string) {
    await this.sql`
      UPDATE attribute SET group_id = NULL WHERE workspace_id = ${workspaceId} AND group_id = ${id}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM attribute_group WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
