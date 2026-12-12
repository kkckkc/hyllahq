import { DatabaseError } from '../../../db/databaseError';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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

  private entityConditions(workspaceId: string, filter: EntityFilter) {
    const conditions = ['workspace_id = ?'];
    const params: unknown[] = [workspaceId];
    for (const column of ['entity_type_id', 'family_id', 'parent_id', 'status'] as const) {
      const value = filter[column];
      if (value !== undefined) {
        conditions.push(`${column} = ?`);
        params.push(value);
      }
    }
    if (filter.catalog !== undefined) {
      conditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = entity.id
          AND ce.catalog_code = ?)`);
      params.push(filter.catalog);
    }
    const rootConditions: string[] = [];
    if (filter.root_catalog !== undefined) {
      rootConditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = a.id
          AND ce.catalog_code = ?)`);
      params.push(filter.root_catalog);
    }
    if (filter.in_catalogs !== undefined) {
      rootConditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = entity.workspace_id AND ce.entity_id = a.id
          AND ce.catalog_code IN (SELECT value FROM json_each(?)))`);
      params.push(JSON.stringify(filter.in_catalogs));
    }
    if (rootConditions.length > 0) {
      conditions.push(`EXISTS (WITH RECURSIVE a(id, parent_id) AS (
        SELECT entity.id, entity.parent_id
        UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
          WHERE p.workspace_id = entity.workspace_id)
        SELECT 1 FROM a WHERE a.parent_id IS NULL AND ${rootConditions.join(' AND ')})`);
    }
    if (filter.matching_roots !== undefined) {
      const search = this.searchConditions(workspaceId, filter.matching_roots);
      conditions.push(`id IN (WITH RECURSIVE m(id) AS (
        SELECT e.id FROM entity e WHERE ${search.where}
        UNION SELECT c.id FROM entity c JOIN m ON c.parent_id = m.id WHERE c.workspace_id = ?)
        SELECT id FROM m)`);
      params.push(...search.params, workspaceId);
    }
    return { conditions, params };
  }

  async listEntities(workspaceId: string, filter: EntityFilter) {
    const { conditions, params } = this.entityConditions(workspaceId, filter);
    return this.all(
      `SELECT * FROM entity WHERE ${conditions.join(' AND ')} ORDER BY created_at, id`,
      params,
      mapEntity
    );
  }

  async listEntityIdsAfter(
    workspaceId: string,
    filter: EntityFilter,
    afterId: string | null,
    limit: number
  ) {
    const { conditions, params } = this.entityConditions(workspaceId, filter);
    if (afterId !== null) {
      conditions.push('id > ?');
      params.push(afterId);
    }
    return this.all(
      `SELECT id FROM entity WHERE ${conditions.join(' AND ')} ORDER BY id LIMIT ?`,
      [...params, limit],
      row => row['id'] as string
    );
  }

  /** The conditions of a search over root entities, aliased `e`. */
  private searchConditions(workspaceId: string, filter: EntityMatchFilter) {
    // Values out of reach are left out of matching and titles. `record` is the column with the id
    // of the root record, whose catalogs the value is in.
    const reachCondition = (alias: string, record: string) => {
      if (filter.value_reach === undefined) return { sql: '', params: [] as string[] };
      const params: string[] = [];
      const covers = filter.value_reach.map(grant => {
        const parts = ['1 = 1'];
        if (grant.locales !== undefined) {
          parts.push(
            `(${alias}.locale = '' OR ${alias}.locale IN (SELECT value FROM json_each(?)))`
          );
          params.push(JSON.stringify(grant.locales));
        }
        if (grant.attributes !== undefined) {
          parts.push(`${alias}.attribute_id IN (SELECT value FROM json_each(?))`);
          params.push(JSON.stringify(grant.attributes));
        }
        if (grant.catalogs !== undefined) {
          parts.push(`EXISTS (SELECT 1 FROM catalog_entity rc
            WHERE rc.workspace_id = ${alias}.workspace_id AND rc.entity_id = ${record}
              AND rc.catalog_code IN (SELECT value FROM json_each(?)))`);
          params.push(JSON.stringify(grant.catalogs));
        }
        return `(${parts.join(' AND ')})`;
      });
      return { sql: `AND (${['1 = 0', ...covers].join(' OR ')})`, params };
    };
    const matched = reachCondition('v', 'e.id');
    // The records listed are roots, so a title is in the catalogs of the entity that holds it
    const titled = reachCondition('v', 'v.entity_id');
    const conditions = ['e.workspace_id = ?', 'e.entity_type_id = ?', 'e.parent_id IS NULL'];
    const params: unknown[] = [workspaceId, filter.entity_type_id];
    if (filter.status !== undefined) {
      conditions.push('e.status = ?');
      params.push(filter.status);
    }
    if (filter.family_id !== undefined) {
      conditions.push('e.family_id = ?');
      params.push(filter.family_id);
    }
    if (filter.catalog !== undefined) {
      conditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id AND ce.catalog_code = ?)`);
      params.push(filter.catalog);
    }
    if (filter.in_catalogs !== undefined) {
      conditions.push(`EXISTS (SELECT 1 FROM catalog_entity ce
        WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id
          AND ce.catalog_code IN (SELECT value FROM json_each(?)))`);
      params.push(JSON.stringify(filter.in_catalogs));
    }
    if (filter.q !== undefined && filter.q !== '') {
      const pattern = likePattern(filter.q);
      conditions.push(`(
        e.id LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM external_identifier x
          WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id AND x.id LIKE ? ESCAPE '\\')
        OR EXISTS (SELECT 1 FROM value_candidate v
          WHERE v.workspace_id = e.workspace_id AND v.entity_id = e.id AND v.state = 'active'
            AND json_type(v.value) = 'text' AND json_extract(v.value, '$') LIKE ? ESCAPE '\\'
            ${matched.sql})
      )`);
      params.push(pattern, pattern, pattern, ...matched.params);
    }
    // No row means nothing is required for the channel and locale, so the record is complete
    const scored =
      filter.completeness_channel !== undefined && filter.completeness_locale !== undefined;
    const scoreSql = `COALESCE((SELECT CASE WHEN c.required = 0 THEN 100
        ELSE (c.filled * 100) / c.required END FROM completeness c
      WHERE c.workspace_id = e.workspace_id AND c.entity_id = e.id
        AND c.channel = ? AND c.locale = ?), 100)`;
    const scoreParams = scored ? [filter.completeness_channel, filter.completeness_locale] : [];
    if (scored && filter.completeness_max !== undefined) {
      conditions.push(`${scoreSql} <= ?`);
      params.push(...scoreParams, filter.completeness_max);
    }
    if (filter.outdated_locale !== undefined) {
      conditions.push(`EXISTS (SELECT 1 FROM value_candidate v
          WHERE v.workspace_id = e.workspace_id AND v.state = 'active' AND v.locale = ?
            ${matched.sql}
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
                    WHERE p.workspace_id = v.workspace_id) SELECT id FROM a)), 0))`);
      params.push(filter.outdated_locale, ...matched.params);
    }
    const where = conditions.join(' AND ');
    return { where, params, titled, scored, scoreSql, scoreParams };
  }

  async searchEntityIds(workspaceId: string, filter: EntityMatchFilter) {
    const { where, params } = this.searchConditions(workspaceId, filter);
    return this.all(
      `SELECT e.id FROM entity e WHERE ${where} ORDER BY e.id`,
      params,
      row => row['id'] as string
    );
  }

  async searchEntities(workspaceId: string, filter: EntitySearchFilter) {
    const { where, params, titled, scored, scoreSql, scoreParams } = this.searchConditions(
      workspaceId,
      filter
    );
    const { total } = this.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM entity e WHERE ${where}`,
      params
    )!;
    const rows = this.all(
      `SELECT e.*, f.label AS family_label, ${scored ? scoreSql : 'NULL'} AS completeness
       FROM entity e
       JOIN family f ON f.workspace_id = e.workspace_id AND f.id = e.family_id
       WHERE ${where} ORDER BY e.created_at, e.id LIMIT ? OFFSET ?`,
      [...scoreParams, ...params, filter.limit, filter.offset],
      row => row
    );

    const titles = new Map<string, string>();
    if (rows.length > 0) {
      const marks = rows.map(() => '?').join(', ');
      const values = this.all(
        `SELECT v.entity_id, json_extract(v.value, '$') AS value FROM value_candidate v
         JOIN attribute a ON a.workspace_id = v.workspace_id AND a.id = v.attribute_id
         WHERE v.workspace_id = ? AND v.state = 'active' AND json_type(v.value) = 'text'
           AND v.entity_id IN (${marks})
           ${titled.sql}
         ORDER BY a.key_attribute ASC, a.sort_order DESC, a.code DESC,
           v.locale DESC, v.channel DESC, v.source DESC`,
        [workspaceId, ...rows.map(row => row['id']), ...titled.params],
        row => row
      );
      // Rows come in reverse order, so the first by key order is written last and wins
      for (const row of values) titles.set(row['entity_id'] as string, row['value'] as string);
    }

    return {
      total,
      items: rows.map(({ family_label, completeness, ...row }) => ({
        entity: mapEntity(row),
        family_label: family_label as string,
        title: titles.get(row['id'] as string) ?? null,
        completeness: completeness === null ? null : Number(completeness)
      }))
    };
  }

  async getEntity(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM entity WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapEntity
    );
  }

  async getEntities(workspaceId: string, ids: readonly string[]) {
    return this.all(
      'SELECT * FROM entity WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))',
      [workspaceId, JSON.stringify(ids)],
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

  async deleteEntity(workspaceId: string, id: string) {
    const children = this.all(
      'SELECT 1 AS n FROM entity WHERE workspace_id = ? AND parent_id = ? LIMIT 1',
      [workspaceId, id],
      row => row
    );
    if (children.length > 0) {
      throw new DatabaseError('foreign', 'The entity still has children');
    }
    const where = 'workspace_id = ? AND entity_id = ?';
    for (const table of [
      'entity_resolved',
      'completeness',
      'value_candidate',
      'external_identifier',
      'import_fingerprint',
      'value_conflict',
      'entity_category',
      'catalog_entity',
      'asset_link_hidden',
      'asset_link'
    ]) {
      this.run(`DELETE FROM ${table} WHERE ${where}`, [workspaceId, id]);
    }
    this.run(
      'DELETE FROM entity_relation WHERE workspace_id = ? AND (source_entity_id = ? OR target_entity_id = ?)',
      [workspaceId, id, id]
    );
    const result = this.run('DELETE FROM entity WHERE workspace_id = ? AND id = ?', [
      workspaceId,
      id
    ]);
    return result.changes === 1;
  }
}
