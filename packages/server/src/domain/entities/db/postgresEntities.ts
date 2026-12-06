import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  EntitiesDatabase,
  EntityDb,
  EntityFilter,
  EntityTypeDb,
  FamilyDb,
  GroupLinkDb
} from './entitiesDatabase';

export class PostgresEntitiesDatabase extends PostgresDatabaseBase implements EntitiesDatabase {
  async listEntityTypes(workspaceId: string) {
    return await this.sql<EntityTypeDb[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} ORDER BY sort_order, code
    `.catch(normalizePostgresError);
  }

  async getEntityType(workspaceId: string, id: string) {
    const rows = await this.sql<EntityTypeDb[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getEntityTypeByCode(workspaceId: string, code: string) {
    const rows = await this.sql<EntityTypeDb[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async nextEntityTypeSortOrder(workspaceId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM entity_type
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createEntityType(entityType: EntityTypeDb) {
    await this.sql`INSERT INTO entity_type ${this.sql(entityType)}`.catch(normalizePostgresError);
  }

  async updateEntityType(
    update: Pick<EntityTypeDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = await this.sql`
      UPDATE entity_type SET label = ${update.label}, sort_order = ${update.sort_order},
        updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listEntityTypeGroups(workspaceId: string) {
    return await this.sql<GroupLinkDb[]>`
      SELECT entity_type_id AS owner_id, group_id FROM entity_type_group
      WHERE workspace_id = ${workspaceId} ORDER BY sort_order
    `.catch(normalizePostgresError);
  }

  async setEntityTypeGroups(workspaceId: string, entityTypeId: string, groupIds: string[]) {
    await this.sql`
      DELETE FROM entity_type_group
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
    `.catch(normalizePostgresError);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      await this.sql`
        INSERT INTO entity_type_group (workspace_id, entity_type_id, group_id, sort_order)
        VALUES (${workspaceId}, ${entityTypeId}, ${groupId}, ${index})
      `.catch(normalizePostgresError);
    }
  }

  async listFamilies(workspaceId: string, entityTypeId?: string) {
    return await this.sql<FamilyDb[]>`
      SELECT * FROM family
      WHERE workspace_id = ${workspaceId}
        AND (${entityTypeId ?? null}::text IS NULL OR entity_type_id = ${entityTypeId ?? null})
      ORDER BY is_default DESC, sort_order, code
    `.catch(normalizePostgresError);
  }

  async getFamily(workspaceId: string, id: string) {
    const rows = await this.sql<FamilyDb[]>`
      SELECT * FROM family WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getDefaultFamily(workspaceId: string, entityTypeId: string) {
    const rows = await this.sql<FamilyDb[]>`
      SELECT * FROM family
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId} AND is_default
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async nextFamilySortOrder(workspaceId: string, entityTypeId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM family
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createFamily(family: FamilyDb) {
    await this.sql`INSERT INTO family ${this.sql(family)}`.catch(normalizePostgresError);
  }

  async updateFamily(
    update: Pick<FamilyDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ) {
    const result = await this.sql`
      UPDATE family SET label = ${update.label}, sort_order = ${update.sort_order},
        updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteFamily(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM family_group WHERE workspace_id = ${workspaceId} AND family_id = ${id}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM family WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listFamilyGroups(workspaceId: string) {
    return await this.sql<GroupLinkDb[]>`
      SELECT family_id AS owner_id, group_id FROM family_group
      WHERE workspace_id = ${workspaceId} ORDER BY sort_order
    `.catch(normalizePostgresError);
  }

  async setFamilyGroups(workspaceId: string, familyId: string, groupIds: string[]) {
    await this.sql`
      DELETE FROM family_group WHERE workspace_id = ${workspaceId} AND family_id = ${familyId}
    `.catch(normalizePostgresError);
    for (const [index, groupId] of [...new Set(groupIds)].entries()) {
      await this.sql`
        INSERT INTO family_group (workspace_id, family_id, group_id, sort_order)
        VALUES (${workspaceId}, ${familyId}, ${groupId}, ${index})
      `.catch(normalizePostgresError);
    }
  }

  async listEntities(workspaceId: string, filter: EntityFilter) {
    return await this.sql<EntityDb[]>`
      SELECT * FROM entity
      WHERE workspace_id = ${workspaceId}
        AND (${filter.entity_type_id ?? null}::text IS NULL
          OR entity_type_id = ${filter.entity_type_id ?? null})
        AND (${filter.family_id ?? null}::text IS NULL OR family_id = ${filter.family_id ?? null})
        AND (${filter.parent_id ?? null}::text IS NULL OR parent_id = ${filter.parent_id ?? null})
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
  }

  async getEntity(workspaceId: string, id: string) {
    const rows = await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createEntity(entity: EntityDb) {
    await this.sql`INSERT INTO entity ${this.sql(entity)}`.catch(normalizePostgresError);
  }

  async updateEntity(
    update: Pick<
      EntityDb,
      'id' | 'workspace_id' | 'family_id' | 'status' | 'updated_at' | 'parent_id' | 'axis_key'
    > &
      Partial<Pick<EntityDb, 'variant_definition_id'>>
  ) {
    const result = await this.sql`
      UPDATE entity SET family_id = ${update.family_id}, status = ${update.status},
        updated_at = ${update.updated_at}, parent_id = ${update.parent_id},
        axis_key = ${update.axis_key},
        variant_definition_id = COALESCE(${update.variant_definition_id ?? null}, variant_definition_id)
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
