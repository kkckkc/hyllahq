import { DatabaseError } from '../../../db/databaseError';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  EntitiesDatabase,
  EntityDb,
  EntityFilter,
  EntityMatchFilter,
  EntitySearchFilter,
  EntityTypeDb,
  FamilyDb,
  GroupLinkDb
} from './entitiesDatabase';
import { likePattern } from './entitiesDatabase';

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

  private entityConditions(workspaceId: string, filter: EntityFilter) {
    const rootConditions =
      filter.root_catalog === undefined && filter.in_catalogs === undefined
        ? this.sql``
        : this.sql`AND EXISTS (WITH RECURSIVE a(id, parent_id) AS (
          SELECT entity.id, entity.parent_id
          UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
            WHERE p.workspace_id = entity.workspace_id)
          SELECT 1 FROM a WHERE a.parent_id IS NULL
            AND (${filter.root_catalog ?? null}::text IS NULL OR EXISTS (
              SELECT 1 FROM catalog_entity ce
              WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = a.id
                AND ce.catalog_code = ${filter.root_catalog ?? null}))
            AND (${filter.in_catalogs === undefined} OR EXISTS (
              SELECT 1 FROM catalog_entity ce
              WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = a.id
                AND ce.catalog_code = ANY(${[...(filter.in_catalogs ?? [])]}::text[]))))`;
    return this.sql`
      workspace_id = ${workspaceId}
        AND (${filter.entity_type_id ?? null}::text IS NULL
          OR entity_type_id = ${filter.entity_type_id ?? null})
        AND (${filter.family_id ?? null}::text IS NULL OR family_id = ${filter.family_id ?? null})
        AND (${filter.parent_id ?? null}::text IS NULL OR parent_id = ${filter.parent_id ?? null})
        AND (${filter.status ?? null}::text IS NULL OR status = ${filter.status ?? null})
        AND (${filter.catalog ?? null}::text IS NULL OR EXISTS (
          SELECT 1 FROM catalog_entity ce
          WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = entity.id
            AND ce.catalog_code = ${filter.catalog ?? null}))
        ${rootConditions}
      ${
        filter.matching_roots === undefined
          ? this.sql``
          : this.sql`AND id IN (WITH RECURSIVE m(id) AS (
        SELECT e.id FROM entity e
          WHERE ${this.searchConditions(workspaceId, filter.matching_roots).where}
        UNION SELECT c.id FROM entity c JOIN m ON c.parent_id = m.id
          WHERE c.workspace_id = ${workspaceId})
        SELECT id FROM m)`
      }
    `;
  }

  async listEntities(workspaceId: string, filter: EntityFilter) {
    return await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE ${this.entityConditions(workspaceId, filter)}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
  }

  async listEntityIdsAfter(
    workspaceId: string,
    filter: EntityFilter,
    afterId: string | null,
    limit: number
  ) {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM entity WHERE ${this.entityConditions(workspaceId, filter)}
        AND (${afterId}::text IS NULL OR id > ${afterId})
      ORDER BY id LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows.map(row => row.id);
  }

  /** The conditions of a search over root entities, aliased `e`. */
  private searchConditions(workspaceId: string, filter: EntityMatchFilter) {
    // Values out of reach are left out of matching and titles. `record` is the column with the id
    // of the root record, whose catalogs the value is in.
    const reachFilter = (record: ReturnType<typeof this.sql>) => {
      if (filter.value_reach === undefined) return this.sql``;
      const covers = filter.value_reach
        .map(
          grant => this.sql`(TRUE
          ${
            grant.locales === undefined
              ? this.sql``
              : this.sql`AND (v.locale = '' OR v.locale = ANY(${[...grant.locales]}::text[]))`
          }
          ${
            grant.attributes === undefined
              ? this.sql``
              : this.sql`AND v.attribute_id = ANY(${[...grant.attributes]}::text[])`
          }
          ${
            grant.catalogs === undefined
              ? this.sql``
              : this.sql`AND EXISTS (SELECT 1 FROM catalog_entity rc
            WHERE rc.workspace_id = v.workspace_id AND rc.entity_id = ${record}
              AND rc.catalog_code = ANY(${[...grant.catalogs]}::text[]))`
          })`
        )
        .reduce((all, one) => this.sql`${all} OR ${one}`, this.sql`FALSE`);
      return this.sql`AND (${covers})`;
    };
    const matched = reachFilter(this.sql`e.id`);
    // The records listed are roots, so a title is in the catalogs of the entity that holds it
    const titled = reachFilter(this.sql`v.entity_id`);
    const pattern = filter.q === undefined || filter.q === '' ? null : likePattern(filter.q);
    // No row means nothing is required for the channel and locale, so the record is complete
    const scored =
      filter.completeness_channel !== undefined && filter.completeness_locale !== undefined;
    const score = scored
      ? this.sql`COALESCE((SELECT CASE WHEN c.required = 0 THEN 100
          ELSE (c.filled * 100) / c.required END FROM completeness c
        WHERE c.workspace_id = e.workspace_id AND c.entity_id = e.id
          AND c.channel = ${filter.completeness_channel!} AND c.locale = ${filter.completeness_locale!}), 100)`
      : this.sql`NULL`;
    const where = this.sql`
      e.workspace_id = ${workspaceId}
      AND e.entity_type_id = ${filter.entity_type_id}
      AND e.parent_id IS NULL
      ${filter.status === undefined ? this.sql`` : this.sql`AND e.status = ${filter.status}`}
      ${filter.family_id === undefined ? this.sql`` : this.sql`AND e.family_id = ${filter.family_id}`}
      ${
        filter.in_catalogs === undefined
          ? this.sql``
          : this.sql`AND EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id
          AND ce.catalog_code = ANY(${[...filter.in_catalogs]}::text[]))`
      }
      ${
        filter.catalog === undefined
          ? this.sql``
          : this.sql`AND EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id
          AND ce.catalog_code = ${filter.catalog})`
      }
      ${
        pattern === null
          ? this.sql``
          : this.sql`AND (
        e.id ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM external_identifier x
          WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id AND x.id ILIKE ${pattern})
        OR EXISTS (SELECT 1 FROM value_candidate v
          WHERE v.workspace_id = e.workspace_id AND v.entity_id = e.id AND v.state = 'active'
            AND jsonb_typeof(v.value) = 'string' AND (v.value #>> '{}') ILIKE ${pattern}
            ${matched})
      )`
      }
      ${
        scored && filter.completeness_max !== undefined
          ? this.sql`AND ${score} <= ${filter.completeness_max}`
          : this.sql``
      }
      ${
        filter.outdated_locale === undefined
          ? this.sql``
          : this.sql`AND EXISTS (SELECT 1 FROM value_candidate v
          WHERE v.workspace_id = e.workspace_id AND v.state = 'active' AND v.locale = ${filter.outdated_locale}
            ${matched}
            AND v.source_locale IS NOT NULL AND v.source_sequence IS NOT NULL
            AND v.entity_id IN (WITH RECURSIVE d(id) AS (
              SELECT e.id UNION SELECT c.id FROM entity c JOIN d ON c.parent_id = d.id
                WHERE c.workspace_id = e.workspace_id) SELECT id FROM d)
            AND v.source_sequence < COALESCE((
              SELECT MAX(cs.sequence) FROM value_change vc
              JOIN change_set cs ON cs.id = vc.change_set_id
              WHERE cs.workspace_id = v.workspace_id AND vc.attribute_id = v.attribute_id
                AND vc.locale = v.source_locale AND vc.channel IN (v.channel, '')
                AND vc.entity_id IN (WITH RECURSIVE a(id, parent_id) AS (
                  SELECT id, parent_id FROM entity WHERE workspace_id = v.workspace_id AND id = v.entity_id
                  UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
                    WHERE p.workspace_id = v.workspace_id) SELECT id FROM a)), 0))`
      }
    `;
    return { where, score, titled };
  }

  async searchEntityIds(workspaceId: string, filter: EntityMatchFilter) {
    const { where } = this.searchConditions(workspaceId, filter);
    const rows = await this.sql<{ id: string }[]>`
      SELECT e.id FROM entity e WHERE ${where} ORDER BY e.id
    `.catch(normalizePostgresError);
    return rows.map(row => row.id);
  }

  async searchEntities(workspaceId: string, filter: EntitySearchFilter) {
    const { where, score, titled } = this.searchConditions(workspaceId, filter);
    const counts = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM entity e WHERE ${where}
    `.catch(normalizePostgresError);
    const rows = await this.sql<
      (EntityDb & { family_label: string; completeness: number | null })[]
    >`
      SELECT e.*, f.label AS family_label, ${score}::int AS completeness FROM entity e
      JOIN family f ON f.workspace_id = e.workspace_id AND f.id = e.family_id
      WHERE ${where}
      ORDER BY e.created_at, e.id LIMIT ${filter.limit} OFFSET ${filter.offset}
    `.catch(normalizePostgresError);

    const titles = new Map<string, string>();
    if (rows.length > 0) {
      const values = await this.sql<{ entity_id: string; value: string }[]>`
        SELECT DISTINCT ON (v.entity_id) v.entity_id, v.value #>> '{}' AS value
        FROM value_candidate v
        JOIN attribute a ON a.workspace_id = v.workspace_id AND a.id = v.attribute_id
        WHERE v.workspace_id = ${workspaceId} AND v.state = 'active'
          AND jsonb_typeof(v.value) = 'string'
          AND v.entity_id IN ${this.sql(rows.map(row => row.id))}
          ${titled}
        ORDER BY v.entity_id, a.key_attribute DESC, a.sort_order, a.code,
          v.locale, v.channel, v.source
      `.catch(normalizePostgresError);
      for (const row of values) titles.set(row.entity_id, row.value);
    }

    return {
      total: counts[0]!.total,
      items: rows.map(({ family_label, completeness, ...entity }) => ({
        entity,
        family_label,
        title: titles.get(entity.id) ?? null,
        completeness
      }))
    };
  }

  async getEntity(workspaceId: string, id: string) {
    const rows = await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getEntities(workspaceId: string, ids: readonly string[]) {
    return await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE workspace_id = ${workspaceId} AND id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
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

  async deleteEntity(workspaceId: string, id: string) {
    const children = await this.sql`
      SELECT 1 FROM entity WHERE workspace_id = ${workspaceId} AND parent_id = ${id} LIMIT 1
    `.catch(normalizePostgresError);
    if (children.length > 0) {
      throw new DatabaseError('foreign', 'The entity still has children');
    }
    await this.sql`
      DELETE FROM entity_resolved WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM completeness WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM value_candidate WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM external_identifier WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM import_fingerprint WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM value_conflict WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM entity_category WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM catalog_entity WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM asset_link_hidden WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM asset_link WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM entity_relation
      WHERE workspace_id = ${workspaceId} AND (source_entity_id = ${id} OR target_entity_id = ${id})
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM entity WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
