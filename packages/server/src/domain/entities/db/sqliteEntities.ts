import { leftOutSql } from '../../channels/db/sqliteChannelConditions';
import { catalogMembers, inCatalogsSql } from '../../catalogs/db/sqliteCatalogMembership';
import { DatabaseError } from '../../../db/databaseError';
import { signalSearchOf, type SignalSearch } from './signalSearch';
import { isNegative } from '@hyllahq/api-types/recordFilter';
import { isHigherWorse } from '@hyllahq/api-types/signalsContract';
import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  EntitiesDatabase,
  EntityDb,
  EntityFilter,
  EntityMatchFilter,
  TitleScope,
  EntitySearchFilter,
  EntityTypeDb,
  EntityTypeUpdateDb,
  FamilyDb,
  GroupLinkDb,
  IdentifierTypeDb,
  NewEntityTypeDb,
  PrimaryIdentifierRow,
  FamilyHiddenAttributeDb,
  HiddenAttributeDb,
  TitleAttributeDb,
  QuickSearchFilter,
  QuickSearchRow
} from './entitiesDatabase';
import {
  facetPlace,
  leastCount,
  likePattern,
  type FamilyUpdateDb,
  mapPrimaryIdentifier,
  type NewFamilyDb,
  type Membership,
  membershipOf,
  MIN_INDEXED_QUERY,
  numericBound,
  type ReadPlace,
  readableIn,
  type SearchAttributeCondition,
  type SearchCondition,
  withoutImpliedReach,
  QUICK_SEARCH_CANDIDATES,
  withoutFacet
} from './entitiesDatabase';
import type { FacetValue } from '@hyllahq/api-types/entitiesContract';
import type { PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';

const dates = (row: Record<string, unknown>) => ({
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const mapEntityType = (row: Record<string, unknown>): EntityTypeDb => ({
  ...(row as EntityTypeDb),
  labels: JSON.parse(row['labels'] as string),
  asset_roles: JSON.parse((row['asset_roles'] as string | null) ?? '[]'),
  can_be_categorized: row['can_be_categorized'] === 1,
  ...dates(row)
});

const mapFamily = (row: Record<string, unknown>): FamilyDb => ({
  ...(row as FamilyDb),
  labels: JSON.parse(row['labels'] as string),
  is_default: row['is_default'] === 1,
  ...dates(row)
});

const mapEntity = (row: Record<string, unknown>): EntityDb => ({
  ...(row as EntityDb),
  ...dates(row)
});

const mapIdentifierType = (row: Record<string, unknown>) => row as IdentifierTypeDb;

const mapLink = (row: Record<string, unknown>) => row as GroupLinkDb;

/** A part of a query with the values it takes. */
type Part = { sql: string; params: unknown[] };

/** The whole text as one phrase, so that nothing in it is read as search syntax. */
const ftsPhrase = (text: string) => `"${text.replaceAll('"', '""')}"`;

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

  async createEntityType(entityType: NewEntityTypeDb) {
    this.run(
      `INSERT INTO entity_type (id, workspace_id, code, label, labels, icon, plugin, asset_roles,
         can_be_categorized, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entityType.id,
        entityType.workspace_id,
        entityType.code,
        entityType.label,
        JSON.stringify(entityType.labels ?? {}),
        entityType.icon ?? null,
        entityType.plugin,
        JSON.stringify(entityType.asset_roles ?? []),
        entityType.can_be_categorized ? 1 : 0,
        entityType.sort_order,
        entityType.created_at.toISOString(),
        entityType.updated_at.toISOString()
      ]
    );
  }

  async updateEntityType(update: EntityTypeUpdateDb) {
    const result = this.run(
      `UPDATE entity_type
       SET label = COALESCE(?, label), labels = COALESCE(?, labels),
           sort_order = COALESCE(?, sort_order),
           icon = CASE WHEN ? THEN ? ELSE icon END,
           asset_roles = CASE WHEN ? THEN ? ELSE asset_roles END,
           can_be_categorized = COALESCE(?, can_be_categorized), updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label ?? null,
        update.labels === undefined ? null : JSON.stringify(update.labels),
        update.sort_order ?? null,
        update.icon === undefined ? 0 : 1,
        update.icon ?? null,
        update.asset_roles === undefined ? 0 : 1,
        update.asset_roles === undefined ? null : JSON.stringify(update.asset_roles),
        update.can_be_categorized === undefined ? null : Number(update.can_be_categorized),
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

  async listIdentifierTypes(workspaceId: string, entityTypeId?: string) {
    return this.all(
      `SELECT * FROM entity_type_identifier_type
       WHERE workspace_id = ? ${entityTypeId === undefined ? '' : 'AND entity_type_id = ?'}
       ORDER BY entity_type_id, sort_order, code`,
      entityTypeId === undefined ? [workspaceId] : [workspaceId, entityTypeId],
      mapIdentifierType
    );
  }

  async lockIdentifierType(workspaceId: string, entityTypeId: string, code: string) {
    return this.get<IdentifierTypeDb>(
      `SELECT * FROM entity_type_identifier_type
       WHERE workspace_id = ? AND entity_type_id = ? AND code = ?`,
      [workspaceId, entityTypeId, code]
    );
  }

  async createIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>) {
    const { workspace_id, entity_type_id, code, label, format } = identifierType;
    this.run(
      `INSERT INTO entity_type_identifier_type
         (workspace_id, entity_type_id, code, label, format, sort_order)
       VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), -1) + 1
         FROM entity_type_identifier_type WHERE workspace_id = ? AND entity_type_id = ?))`,
      [workspace_id, entity_type_id, code, label, format, workspace_id, entity_type_id]
    );
  }

  async updateIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>) {
    const { workspace_id, entity_type_id, code, label, format } = identifierType;
    const result = this.run(
      `UPDATE entity_type_identifier_type SET label = ?, format = ?
       WHERE workspace_id = ? AND entity_type_id = ? AND code = ?`,
      [label, format, workspace_id, entity_type_id, code]
    );
    return result.changes === 1;
  }

  async deleteIdentifierType(workspaceId: string, entityTypeId: string, code: string) {
    const result = this.run(
      `DELETE FROM entity_type_identifier_type
       WHERE workspace_id = ? AND entity_type_id = ? AND code = ?`,
      [workspaceId, entityTypeId, code]
    );
    return result.changes === 1;
  }

  async countIdentifierUse(workspaceId: string, entityTypeId: string) {
    const rows = this.all(
      `SELECT i.system, COUNT(DISTINCT i.entity_id) AS count FROM external_identifier i
       JOIN entity e ON e.workspace_id = i.workspace_id AND e.id = i.entity_id
       WHERE i.workspace_id = ? AND e.entity_type_id = ? GROUP BY i.system`,
      [workspaceId, entityTypeId],
      row => row as { system: string; count: number }
    );
    return new Map(rows.map(row => [row.system, row.count]));
  }

  async listPrimaryIdentifiers(workspaceId: string) {
    return this.all(
      'SELECT * FROM entity_type_primary_identifier WHERE workspace_id = ?',
      [workspaceId],
      row => mapPrimaryIdentifier(row as PrimaryIdentifierRow)
    );
  }

  async setPrimaryIdentifier(
    workspaceId: string,
    entityTypeId: string,
    identifier: PrimaryIdentifier | null
  ) {
    if (identifier === null) {
      this.run(
        'DELETE FROM entity_type_primary_identifier WHERE workspace_id = ? AND entity_type_id = ?',
        [workspaceId, entityTypeId]
      );
      return;
    }
    this.run(
      `INSERT INTO entity_type_primary_identifier
         (workspace_id, entity_type_id, attribute_id, identifier_type_code)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_type_id) DO UPDATE SET
         attribute_id = excluded.attribute_id, identifier_type_code = excluded.identifier_type_code`,
      [
        workspaceId,
        entityTypeId,
        identifier.kind === 'attribute' ? identifier.attribute_id : null,
        identifier.kind === 'identifier_type' ? identifier.code : null
      ]
    );
  }

  async primaryIdentifiersOf(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'>
  ) {
    if (ids.length === 0) return new Map<string, string>();
    const reach = this.reachCondition(filter, 's', 's.entity_id');
    const rows = this.all(
      `SELECT e.id, CASE WHEN p.attribute_id IS NOT NULL THEN
           (SELECT s.text FROM search_value s
            WHERE s.workspace_id = e.workspace_id AND s.entity_id = e.id
              AND s.attribute_id = p.attribute_id
              AND s.locale = '' AND s.catalog = '' AND s.channel = '' ${reach.sql}
              AND ${this.familyHas('p.attribute_id')} LIMIT 1)
         ELSE
           (SELECT x.id FROM external_identifier x
            WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id
              AND x.system = p.identifier_type_code
            ORDER BY x.created_at, x.id LIMIT 1)
         END AS identifier
       FROM entity e
       JOIN entity_type_primary_identifier p
         ON p.workspace_id = e.workspace_id AND p.entity_type_id = e.entity_type_id
       WHERE e.workspace_id = ? AND e.id IN (SELECT value FROM json_each(?))`,
      [...reach.params, workspaceId, JSON.stringify(ids)],
      row => row as { id: string; identifier: string | null }
    );
    return new Map(rows.flatMap(row => (row.identifier ? [[row.id, row.identifier]] : [])));
  }

  async listTitleAttributes(workspaceId: string) {
    return this.all(
      'SELECT entity_type_id, attribute_id FROM entity_type_title_attribute WHERE workspace_id = ?',
      [workspaceId],
      row => row as TitleAttributeDb
    );
  }

  async setTitleAttribute(workspaceId: string, entityTypeId: string, attributeId: string | null) {
    if (attributeId === null) {
      this.run(
        'DELETE FROM entity_type_title_attribute WHERE workspace_id = ? AND entity_type_id = ?',
        [workspaceId, entityTypeId]
      );
      return;
    }
    this.run(
      `INSERT INTO entity_type_title_attribute (workspace_id, entity_type_id, attribute_id)
       VALUES (?, ?, ?)
       ON CONFLICT (workspace_id, entity_type_id) DO UPDATE SET attribute_id = excluded.attribute_id`,
      [workspaceId, entityTypeId, attributeId]
    );
  }

  async listHiddenAttributes(workspaceId: string) {
    return this.all(
      `SELECT entity_type_id, attribute_id FROM entity_type_hidden_attribute
       WHERE workspace_id = ? ORDER BY entity_type_id, attribute_id`,
      [workspaceId],
      row => row as HiddenAttributeDb
    );
  }

  async setHiddenAttributes(
    workspaceId: string,
    entityTypeId: string,
    attributeIds: readonly string[]
  ) {
    this.run(
      'DELETE FROM entity_type_hidden_attribute WHERE workspace_id = ? AND entity_type_id = ?',
      [workspaceId, entityTypeId]
    );
    for (const attributeId of new Set(attributeIds)) {
      this.run(
        `INSERT INTO entity_type_hidden_attribute (workspace_id, entity_type_id, attribute_id)
         VALUES (?, ?, ?)`,
        [workspaceId, entityTypeId, attributeId]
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

  async createFamily(family: NewFamilyDb) {
    this.run(
      `INSERT INTO family (id, workspace_id, entity_type_id, code, label, labels, is_default,
         sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        family.id,
        family.workspace_id,
        family.entity_type_id,
        family.code,
        family.label,
        JSON.stringify(family.labels ?? {}),
        family.is_default ? 1 : 0,
        family.sort_order,
        family.created_at.toISOString(),
        family.updated_at.toISOString()
      ]
    );
  }

  async updateFamily(update: FamilyUpdateDb) {
    const result = this.run(
      `UPDATE family SET label = ?, labels = COALESCE(?, labels), sort_order = ?, updated_at = ?
       WHERE workspace_id = ? AND id = ?`,
      [
        update.label,
        update.labels === undefined ? null : JSON.stringify(update.labels),
        update.sort_order,
        update.updated_at.toISOString(),
        update.workspace_id,
        update.id
      ]
    );
    return result.changes === 1;
  }

  async deleteFamily(workspaceId: string, id: string) {
    this.run('DELETE FROM family_hidden_attribute WHERE workspace_id = ? AND family_id = ?', [
      workspaceId,
      id
    ]);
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

  async listFamilyHiddenAttributes(workspaceId: string) {
    return this.all(
      `SELECT family_id, attribute_id FROM family_hidden_attribute
       WHERE workspace_id = ? ORDER BY family_id, attribute_id`,
      [workspaceId],
      row => row as FamilyHiddenAttributeDb
    );
  }

  async setFamilyHiddenAttributes(
    workspaceId: string,
    familyId: string,
    attributeIds: readonly string[]
  ) {
    this.run('DELETE FROM family_hidden_attribute WHERE workspace_id = ? AND family_id = ?', [
      workspaceId,
      familyId
    ]);
    for (const attributeId of new Set(attributeIds)) {
      this.run(
        `INSERT INTO family_hidden_attribute (workspace_id, family_id, attribute_id)
         VALUES (?, ?, ?)`,
        [workspaceId, familyId, attributeId]
      );
    }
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
    if (filter.family_ids !== undefined) {
      conditions.push('family_id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(filter.family_ids));
    }
    if (filter.catalog !== undefined) {
      conditions.push(inCatalogsSql('entity.workspace_id', 'entity.id', '(SELECT ? AS value)'));
      params.push(filter.catalog);
    }
    const rootConditions: string[] = [];
    if (filter.root_catalog !== undefined) {
      rootConditions.push(inCatalogsSql('entity.workspace_id', 'entity.id', '(SELECT ? AS value)'));
      params.push(filter.root_catalog);
    }
    if (filter.in_catalogs !== undefined) {
      rootConditions.push(inCatalogsSql('entity.workspace_id', 'entity.id'));
      params.push(JSON.stringify(filter.in_catalogs));
    }
    if (rootConditions.length > 0) {
      conditions.push(...rootConditions);
    }
    if (filter.root_ids !== undefined) {
      conditions.push(`id IN (WITH RECURSIVE m(id) AS (
        SELECT id FROM entity WHERE workspace_id = ? AND parent_id IS NULL
          AND id IN (SELECT value FROM json_each(?))
        UNION SELECT c.id FROM m CROSS JOIN entity c WHERE c.parent_id = m.id AND c.workspace_id = ?)
        SELECT id FROM m)`);
      params.push(workspaceId, JSON.stringify(filter.root_ids), workspaceId);
    }
    for (const catalogs of filter.within_catalogs ?? []) {
      conditions.push(inCatalogsSql('entity.workspace_id', 'entity.id'));
      params.push(JSON.stringify(catalogs));
    }
    if (filter.channel_conditions !== undefined) {
      conditions.push(`NOT ${leftOutSql('entity.workspace_id', '?', 'entity.id')}`);
      params.push(filter.channel_conditions);
    }
    if (filter.matching_roots !== undefined) {
      const search = this.searchConditions(workspaceId, filter.matching_roots);
      conditions.push(`id IN (WITH RECURSIVE m(id) AS (
        SELECT e.id FROM entity e WHERE ${search.where}
        UNION SELECT c.id FROM m CROSS JOIN entity c WHERE c.parent_id = m.id AND c.workspace_id = ?)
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

  async countEntities(workspaceId: string, filter: EntityFilter) {
    const { conditions, params } = this.entityConditions(workspaceId, filter);
    return this.get(
      `SELECT COUNT(*) AS total FROM entity
       WHERE ${conditions.join(' AND ')} AND status <> 'archived'`,
      params,
      row => Number(row['total'])
    )!;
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

  /** That `record` is in one of the catalogs, for a condition that goes through many records. */
  private memberOf(workspaceId: string, catalogs: readonly string[], record: string) {
    return {
      // The plus keeps SQLite from starting at the members instead of at what is searched for
      sql: `+${record} IN (SELECT value FROM json_each(?))`,
      params: [catalogMembers(this.db, workspaceId, catalogs)]
    };
  }

  /**
   * The values the user may read, as a condition on `alias`. Values out of reach are left out of
   * matching, counts and titles. Catalog reach applies to the record holding the value.
   */
  private membershipCondition(
    workspaceId: string,
    membership: Membership,
    workspace: string,
    record: string
  ) {
    const parts: string[] = [];
    const params: string[] = [];
    const { in_catalogs, catalogs = [], channels = [] } = membership;
    for (const list of [...(in_catalogs === undefined ? [] : [in_catalogs]), ...catalogs]) {
      const members = this.memberOf(workspaceId, list, record);
      parts.push(members.sql);
      params.push(...members.params);
    }
    for (const channel of channels) {
      parts.push(`EXISTS (SELECT 1 FROM channel h WHERE h.workspace_id = ${workspace} AND h.code = ?
        AND (h.catalog_code IS NULL OR ${inCatalogsSql('h.workspace_id', record, '(SELECT h.catalog_code AS value)')})
        AND NOT ${leftOutSql('h.workspace_id', 'h.code', record)})`);
      params.push(channel);
    }
    return { sql: parts.map(part => `AND ${part}`).join(' '), params };
  }

  private reachCondition(
    filter: Pick<EntityMatchFilter, 'value_reach'>,
    alias: string,
    record: string,
    /** The workspace, when the condition goes through many records rather than those of a page. */
    scanned?: string
  ) {
    if (filter.value_reach === undefined) return { sql: '', params: [] as string[] };
    const params: string[] = [];
    const covers = filter.value_reach.map(grant => {
      const parts = ['1 = 1'];
      if (grant.locales !== undefined) {
        parts.push(`(${alias}.locale = '' OR ${alias}.locale IN (SELECT value FROM json_each(?)))`);
        params.push(JSON.stringify(grant.locales));
      }
      if (grant.attributes !== undefined) {
        parts.push(`${alias}.attribute_id IN (SELECT value FROM json_each(?))`);
        params.push(JSON.stringify(grant.attributes));
      }
      if (grant.catalogs !== undefined) {
        const { sql, params: held } =
          scanned === undefined
            ? {
                sql: inCatalogsSql(`${alias}.workspace_id`, record),
                params: [JSON.stringify(grant.catalogs)]
              }
            : this.memberOf(scanned, grant.catalogs, record);
        parts.push(sql);
        params.push(...held);
      }
      return `(${parts.join(' AND ')})`;
    });
    return { sql: `AND (${['1 = 0', ...covers].join(' OR ')})`, params };
  }

  /**
   * That the family of the record `e` has the attribute; values of an attribute it does not have
   * are dormant and match nothing.
   */
  private inFamily(attributeId: string) {
    return { sql: this.familyHas('?'), params: [attributeId, attributeId, attributeId] };
  }

  private familyHas(attribute: '?' | 'p.attribute_id') {
    return `EXISTS (SELECT 1 FROM attribute_group_member m
        WHERE m.workspace_id = e.workspace_id AND m.attribute_id = ${attribute} AND (
          m.group_id IN (SELECT fg.group_id FROM family_group fg
            WHERE fg.workspace_id = e.workspace_id AND fg.family_id = e.family_id)
          OR m.group_id IN (SELECT tg.group_id FROM entity_type_group tg
            WHERE tg.workspace_id = e.workspace_id AND tg.entity_type_id = e.entity_type_id)))
      AND NOT EXISTS (SELECT 1 FROM entity_type_hidden_attribute ha
        WHERE ha.workspace_id = e.workspace_id AND ha.entity_type_id = e.entity_type_id
          AND ha.attribute_id = ${attribute})
      AND NOT EXISTS (SELECT 1 FROM family_hidden_attribute fh
        WHERE fh.workspace_id = e.workspace_id AND fh.family_id = e.family_id
          AND fh.attribute_id = ${attribute})`;
  }

  /** That neither the entity type nor the family of the row's record hides the attribute of the row. */
  private notHidden(alias: 's' | 'v') {
    return `NOT EXISTS (SELECT 1 FROM entity he
      JOIN entity_type_hidden_attribute ha ON ha.workspace_id = he.workspace_id
        AND ha.entity_type_id = he.entity_type_id
      WHERE he.workspace_id = ${alias}.workspace_id AND he.id = ${alias}.entity_id
        AND ha.attribute_id = ${alias}.attribute_id)
      AND NOT EXISTS (SELECT 1 FROM entity he
      JOIN family_hidden_attribute fh ON fh.workspace_id = he.workspace_id
        AND fh.family_id = he.family_id
      WHERE he.workspace_id = ${alias}.workspace_id AND he.id = ${alias}.entity_id
        AND fh.attribute_id = ${alias}.attribute_id)`;
  }

  /**
   * That the row `s` is what the asked locale and channel read on its entity: its own value at
   * them or for the catalog of the channel, or one without locale, channel or catalog that nothing
   * more specific replaces.
   */
  private scopeCondition(workspaceId: string, { locale, channel }: ReadPlace) {
    if (locale === undefined && channel === undefined) return { sql: '', params: [] as string[] };
    const params: string[] = [];
    const parts: string[] = [];
    // The catalog the channel is in, which is the same for every row
    const catalog = `COALESCE(
      (SELECT h.catalog_code FROM channel h WHERE h.workspace_id = ? AND h.code = ?), '')`;
    if (locale !== undefined) {
      parts.push(`s.locale IN (?, '')`);
      params.push(locale);
    }
    if (channel !== undefined) {
      parts.push(`s.channel IN (?, '') AND s.catalog IN (${catalog}, '')`);
      params.push(channel, workspaceId, channel);
    }
    const better: string[] = [];
    if (locale !== undefined) {
      better.push(
        channel === undefined
          ? `(s.locale = '' AND o.locale = ? AND o.channel = s.channel AND o.catalog = s.catalog)`
          : `(s.locale = '' AND o.locale = ? AND o.channel IN (?, '')
              AND o.catalog IN (${catalog}, ''))`
      );
      params.push(locale, ...(channel === undefined ? [] : [channel, workspaceId, channel]));
    }
    if (channel !== undefined) {
      better.push(
        `(o.locale = s.locale AND s.channel = '' AND o.channel = ?)`,
        `(o.locale = s.locale AND s.channel = '' AND s.catalog = '' AND o.catalog <> ''
            AND o.catalog = ${catalog})`
      );
      params.push(channel, workspaceId, channel);
    }
    parts.push(`NOT EXISTS (SELECT 1 FROM search_value o
      WHERE o.workspace_id = s.workspace_id AND o.entity_id = s.entity_id
        AND o.attribute_id = s.attribute_id AND (${better.join(' OR ')}))`);
    return { sql: parts.map(part => `AND ${part}`).join(' '), params };
  }

  /**
   * The ids of the records that show one of the values `held` gives, as rows of `id`, `attribute_id`,
   * `locale`, `catalog` and `channel`: those that hold it, and the variants below them down to one with a
   * value of its own that is read instead, as `resolveValue` does.
   */
  private inheriting(
    workspaceId: string,
    held: { sql: string; params: readonly unknown[] },
    { locale, channel }: ReadPlace
  ) {
    const locales = locale === undefined ? 'h.locale' : '?';
    const channels =
      channel === undefined
        ? `o.channel IN (h.channel, '') AND o.catalog IN (h.catalog, '')`
        : `o.channel IN (?, '') AND o.catalog IN (COALESCE(
            (SELECT ch.catalog_code FROM channel ch WHERE ch.workspace_id = ? AND ch.code = ?), ''), '')`;
    return {
      sql: `(WITH RECURSIVE h(id, attribute_id, locale, catalog, channel) AS (
          ${held.sql}
          UNION SELECT c.id, h.attribute_id, h.locale, h.catalog, h.channel
            FROM h JOIN entity c ON c.parent_id = h.id
            WHERE c.workspace_id = ? AND NOT EXISTS (SELECT 1 FROM search_value o
              WHERE o.workspace_id = ? AND o.entity_id = c.id AND o.attribute_id = h.attribute_id
                AND o.locale IN (${locales}, '') AND ${channels}))
        SELECT id FROM h)`,
      params: [
        ...held.params,
        workspaceId,
        workspaceId,
        ...(locale === undefined ? [] : [locale]),
        ...(channel === undefined ? [] : [channel, workspaceId, channel])
      ]
    };
  }

  /** How many entries the value of the row `s` has; an empty one has a row as well. */
  private readonly entriesOfValue = `SELECT COUNT(*) FROM search_value x
    WHERE x.workspace_id = s.workspace_id AND x.entity_id = s.entity_id
      AND x.attribute_id = s.attribute_id AND x.locale = s.locale AND x.catalog = s.catalog
      AND x.channel = s.channel`;

  /** That the indexed value `s` is what the condition, or the one it is the opposite of, asks. */
  private valueTest(condition: SearchAttributeCondition): Part {
    switch (condition.op) {
      case 'any_of':
      case 'none_of':
        return {
          sql: 's.value_key IN (SELECT value FROM json_each(?))',
          params: [JSON.stringify(condition.values)]
        };
      case 'is_empty':
      case 'is_not_empty':
        // An empty value is indexed as such
        return { sql: "(s.value_key IS NULL OR s.value_key <> '')", params: [] };
      case 'range': {
        const parts: string[] = [];
        const params: unknown[] = [];
        for (const [bound, operator] of [
          [condition.min, '>='],
          [condition.max, '<=']
        ] as const) {
          if (bound === undefined) continue;
          const number = numericBound(bound);
          parts.push(
            number === null
              ? `s.value_key ${operator} ? AND s.value_key <> ''`
              : `s.number ${operator} ?`
          );
          params.push(number ?? bound);
        }
        return { sql: parts.join(' AND ') || '1 = 0', params };
      }
      case 'contains':
      case 'not_contains':
        return {
          sql: 's.id IN (SELECT rowid FROM search_text WHERE search_text MATCH ?)',
          params: [ftsPhrase(condition.text)]
        };
      case 'at_least':
      case 'at_most':
        return {
          sql: `s.value_key <> '' AND (${this.entriesOfValue}) >= ?`,
          params: [leastCount(condition)]
        };
      case 'equals':
      case 'not_equals': {
        const { keys, number, list } = condition.indexed;
        const parts: string[] = [];
        const params: unknown[] = [];
        if (number !== null) {
          parts.push('s.number = ?');
          params.push(number);
        }
        if (keys.length > 0) {
          parts.push('s.value_key = ?');
          params.push(keys[0]);
        }
        if (list) {
          parts.push(
            `(${this.entriesOfValue}) = ?`,
            `(${this.entriesOfValue} AND x.value_key IN (SELECT value FROM json_each(?))) = ?`
          );
          params.push(keys.length, JSON.stringify(keys), keys.length);
        }
        return { sql: parts.join(' AND ') || '1 = 0', params };
      }
    }
  }

  /** That the values of the attribute on the record `e` can be read, so that none is said truly. */
  private readable(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchAttributeCondition
  ): Part {
    const catalogs = readableIn(filter, condition);
    return catalogs === 'all'
      ? { sql: '1 = 1', params: [] }
      : this.memberOf(workspaceId, catalogs, 'e.id');
  }

  /**
   * That the record `e`, or a variant below it, holds a matching value; a variant can inherit it.
   * What asks for the opposite holds when none of them does.
   */
  private attributeCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchAttributeCondition
  ): Part {
    const { attribute_id, locale, channel } = condition;
    const test = this.valueTest(condition);
    const scope = this.scopeCondition(workspaceId, { locale, channel });
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      's.workspace_id',
      's.entity_id'
    );
    const reach = this.reachCondition(withoutImpliedReach(filter), 's', 's.entity_id', workspaceId);
    const matching = `FROM search_value s WHERE s.workspace_id = ? AND s.attribute_id = ?
      AND ${test.sql} ${scope.sql} ${membership.sql} ${reach.sql}`;
    const params = [
      workspaceId,
      attribute_id,
      ...test.params,
      ...scope.params,
      ...membership.params,
      ...reach.params
    ];
    const showing =
      filter.level === 'variant'
        ? this.inheriting(
            workspaceId,
            {
              sql: `SELECT s.entity_id, s.attribute_id, s.locale, s.catalog, s.channel ${matching}`,
              params
            },
            { locale, channel }
          )
        : { sql: `(SELECT s.root_id ${matching})`, params };
    const family = this.inFamily(attribute_id);
    const holds = {
      sql: `e.id IN ${showing.sql} AND ${family.sql}`,
      params: [...showing.params, ...family.params]
    };
    if (!isNegative(condition)) return holds;
    const readable = this.readable(workspaceId, filter, condition);
    return {
      sql: `NOT (${holds.sql}) AND ${readable.sql}`,
      params: [...holds.params, ...readable.params]
    };
  }

  /**
   * That the record `e`, or a variant below it, has a translation into the locale whose source
   * changed after it was made, on the record that holds it or one it inherits from. The set is
   * worked out once for the search, not once for each record.
   */
  private outdatedCondition(workspaceId: string, filter: EntityMatchFilter, locale: string) {
    const reach = this.reachCondition(withoutImpliedReach(filter), 'o', 'o.entity_id', workspaceId);
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      'o.workspace_id',
      'o.entity_id'
    );
    if (filter.level === 'variant') {
      const showing = this.inheriting(
        workspaceId,
        {
          sql: `SELECT o.entity_id, o.attribute_id, o.locale, o.catalog, o.channel
            FROM outdated_translation o
            WHERE o.workspace_id = ? AND o.locale = ? ${membership.sql} ${reach.sql}`,
          params: [workspaceId, locale, ...membership.params, ...reach.params]
        },
        {}
      );
      return { sql: `e.id IN ${showing.sql}`, params: showing.params };
    }
    return {
      sql: `e.id IN (SELECT o.root_id FROM outdated_translation o
        WHERE o.workspace_id = ? AND o.locale = ? ${membership.sql} ${reach.sql})`,
      params: [workspaceId, locale, ...membership.params, ...reach.params]
    };
  }

  /**
   * The latest value of the signal of each record and variant below it, as rows of `root_id`,
   * `value_number` and `value_text`, for the roots of the entity type. A variant that is matched
   * itself has only its own signals.
   */
  private signalRows(workspaceId: string, signal: SignalSearch, filter: EntityMatchFilter) {
    const itself = filter.level === 'variant';
    const params: unknown[] = [
      workspaceId,
      filter.entity_type_id,
      ...(itself ? [] : [workspaceId]),
      workspaceId,
      signal.channel,
      signal.kind
    ];
    const tree = itself
      ? `SELECT id, id FROM entity
            WHERE workspace_id = ? AND entity_type_id = ? AND parent_id IS NOT NULL`
      : `SELECT id, id FROM entity
            WHERE workspace_id = ? AND entity_type_id = ? AND parent_id IS NULL
          UNION ALL SELECT t.root_id, c.id FROM tree t JOIN entity c ON c.parent_id = t.id
            WHERE c.workspace_id = ?`;
    let locale = '';
    if (signal.locale !== undefined) {
      locale = 'AND s.locale = ?';
      params.push(signal.locale);
    } else if (filter.signal_reach !== undefined) {
      locale = 'AND s.locale IN (SELECT value FROM json_each(?))';
      params.push(JSON.stringify(['', ...filter.signal_reach]));
    }
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      's.workspace_id',
      's.entity_id'
    );
    params.push(...membership.params);
    return {
      sql: `(WITH RECURSIVE tree(root_id, id) AS (
          ${tree})
        SELECT t.root_id AS root_id, s.value_number AS value_number, s.value_text AS value_text
        FROM tree t JOIN channel_signal s ON s.workspace_id = ? AND s.entity_id = t.id
          AND s.channel_code = ? AND s.kind = ? ${locale} ${membership.sql}
        WHERE s.date = (SELECT MAX(d.date) FROM channel_signal d
          WHERE d.workspace_id = s.workspace_id AND d.entity_id = s.entity_id
            AND d.channel_code = s.channel_code AND d.locale = s.locale AND d.kind = s.kind))`,
      params
    };
  }

  /** That the record `e`, or a variant below it, is in one of the categories or one below them. */
  private categoryCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    categoryIds: readonly string[]
  ): Part {
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      'en.workspace_id',
      'en.id'
    );
    return {
      sql: `e.id IN (WITH RECURSIVE
        c(id) AS (SELECT value FROM json_each(?)
          UNION SELECT k.id FROM category k JOIN c ON k.parent_id = c.id
          WHERE k.workspace_id = ?),
        placed(id, parent_id) AS (
          SELECT en.id, en.parent_id FROM entity_category ec
            JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
            WHERE ec.workspace_id = ? AND ec.category_id IN (SELECT id FROM c) ${membership.sql}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN placed ON p.id = placed.parent_id
            WHERE p.workspace_id = ?)
        SELECT id FROM placed WHERE parent_id IS NULL)`,
      params: [
        JSON.stringify(categoryIds),
        workspaceId,
        workspaceId,
        ...membership.params,
        workspaceId
      ]
    };
  }

  /** That the record `e`, with the variants below it, is in no category of the tree. */
  private uncategorizedCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    tree: string
  ): Part {
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      'en.workspace_id',
      'en.id'
    );
    // Without the check of the tree, one that was deleted would match every record
    return {
      sql: `EXISTS (SELECT 1 FROM category_tree ct
          WHERE ct.workspace_id = e.workspace_id AND ct.code = ?)
        AND e.id NOT IN (WITH RECURSIVE placed(id, parent_id) AS (
          SELECT en.id, en.parent_id FROM category c
            JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
            JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
            WHERE c.workspace_id = ? AND c.tree_code = ? ${membership.sql}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN placed ON p.id = placed.parent_id
            WHERE p.workspace_id = ?)
        SELECT id FROM placed WHERE parent_id IS NULL)`,
      params: [tree, workspaceId, tree, ...membership.params, workspaceId]
    };
  }

  /** That the record `e`, or a variant below it, has an external identifier in the system. */
  private identifierCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    system: string
  ): Part {
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      'en.workspace_id',
      'en.id'
    );
    const holders = `FROM external_identifier xi
            JOIN entity en ON en.workspace_id = xi.workspace_id AND en.id = xi.entity_id
            WHERE xi.workspace_id = ? AND xi.system = ? ${membership.sql}`;
    const params = [workspaceId, system, ...membership.params];
    if (filter.level === 'variant') return { sql: `e.id IN (SELECT en.id ${holders})`, params };
    return {
      sql: `e.id IN (WITH RECURSIVE holder(id, parent_id) AS (
          SELECT en.id, en.parent_id ${holders}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN holder ON p.id = holder.parent_id
            WHERE p.workspace_id = ?)
        SELECT id FROM holder WHERE parent_id IS NULL)`,
      params: [...params, workspaceId]
    };
  }

  /** That the text is in the id, an external identifier or a text value of the record `e`. */
  private textCondition(workspaceId: string, filter: EntityMatchFilter, q: string): Part {
    const pattern = likePattern(q);
    // Only a root's own values, so the root id is also the id of the entity that holds it
    const reach = this.reachCondition(filter, 's', 's.entity_id', workspaceId);
    const indexed = [...q].length >= MIN_INDEXED_QUERY;
    // CROSS JOIN reads the text index first; SQLite would otherwise walk every row
    const matching = indexed
      ? `search_text CROSS JOIN search_value s ON s.id = search_text.rowid
           WHERE search_text MATCH ?`
      : "search_value s WHERE s.text LIKE ? ESCAPE '\\'";
    const matchParams = [indexed ? ftsPhrase(q) : pattern, workspaceId, ...reach.params];
    const texts =
      filter.level === 'variant'
        ? this.inheriting(
            workspaceId,
            {
              sql: `SELECT s.entity_id, s.attribute_id, s.locale, s.catalog, s.channel FROM ${matching}
                AND s.workspace_id = ? AND ${this.notHidden('s')} ${reach.sql}`,
              params: matchParams
            },
            {}
          )
        : {
            sql: `(SELECT s.entity_id FROM ${matching}
          AND s.workspace_id = ? AND s.entity_id = s.root_id AND ${this.notHidden('s')} ${reach.sql})`,
            params: matchParams
          };
    return {
      sql: `(
        e.id LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM external_identifier x
          WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id AND x.id LIKE ? ESCAPE '\\')
        OR e.id IN ${texts.sql}
      )`,
      params: [pattern, pattern, ...texts.params]
    };
  }

  /** How complete the record `e` is for a channel and locale. */
  private score(channel: string, locale: string): Part {
    // No row means nothing is required for the channel and locale, so the record is complete
    return {
      sql: `COALESCE((SELECT CASE WHEN c.required = 0 THEN 100
        ELSE (c.filled * 100) / c.required END FROM completeness c
      WHERE c.workspace_id = e.workspace_id AND c.entity_id = e.id
        AND c.channel = ? AND c.locale = ?), 100)`,
      params: [channel, locale]
    };
  }

  private signalCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: Extract<SearchCondition, { field: 'signal' }>
  ): Part {
    const rows = this.signalRows(workspaceId, condition, filter);
    const tests: string[] = [];
    const params: unknown[] = [];
    if (condition.kind === 'listing_status') {
      tests.push('r.value_text IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(condition.statuses ?? []));
    } else {
      if (condition.min !== undefined) {
        tests.push('r.value_number >= ?');
        params.push(condition.min);
      }
      if (condition.max !== undefined) {
        tests.push('r.value_number <= ?');
        params.push(condition.max);
      }
    }
    return {
      sql: `e.id IN (SELECT r.root_id FROM ${rows.sql} r WHERE ${tests.join(' AND ') || '1 = 0'})`,
      params: [...rows.params, ...params]
    };
  }

  /** What one condition asks of the record `e`. */
  private conditionPart(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchCondition
  ): Part {
    const oppositeIf = (negative: boolean, { sql, params }: Part): Part =>
      negative ? { sql: `NOT (${sql})`, params } : { sql, params };
    const never: Part = { sql: '1 = 0', params: [] };
    switch (condition.field) {
      case 'never':
        return never;
      case 'status':
      case 'family': {
        const column = condition.field === 'status' ? 'e.status' : 'e.family_id';
        return oppositeIf(condition.op === 'none_of', {
          sql: `${column} IN (SELECT value FROM json_each(?))`,
          params: [JSON.stringify(condition.values)]
        });
      }
      case 'catalog':
        return oppositeIf(
          condition.op === 'none_of',
          this.memberOf(workspaceId, condition.values, 'e.id')
        );
      case 'channel':
        return {
          sql: `EXISTS (SELECT 1 FROM channel h
            WHERE h.workspace_id = e.workspace_id AND h.code = ? AND (h.catalog_code IS NULL
              OR ${inCatalogsSql('e.workspace_id', 'e.id', '(SELECT h.catalog_code AS value)')})
              AND NOT ${leftOutSql('e.workspace_id', 'h.code', 'e.id')})`,
          params: [condition.channel]
        };
      case 'category':
        return filter.level === 'variant'
          ? never
          : oppositeIf(
              condition.op === 'none_of',
              this.categoryCondition(workspaceId, filter, condition.values)
            );
      case 'uncategorized':
        return filter.level === 'variant'
          ? never
          : this.uncategorizedCondition(workspaceId, filter, condition.tree);
      case 'identifier':
        return oppositeIf(
          condition.op === 'is_empty',
          this.identifierCondition(workspaceId, filter, condition.system)
        );
      case 'attribute':
        return this.attributeCondition(workspaceId, filter, condition);
      case 'text':
        return this.textCondition(workspaceId, filter, condition.text);
      case 'outdated':
        return this.outdatedCondition(workspaceId, filter, condition.locale);
      case 'completeness': {
        const score = this.score(condition.channel, condition.locale);
        const { min = 0, max = 100 } = condition;
        return { sql: `${score.sql} BETWEEN ? AND ?`, params: [...score.params, min, max] };
      }
      case 'readiness':
        return {
          sql: `EXISTS (SELECT 1 FROM readiness_status rs
            WHERE rs.workspace_id = e.workspace_id AND rs.entity_id = e.id
              AND rs.channel = ? AND rs.locale = ? AND rs.status = ?)`,
          params: [condition.channel, condition.locale, condition.value]
        };
      case 'signal':
        return this.signalCondition(workspaceId, filter, condition);
    }
  }

  /** The conditions of a search over root entities, or those of the asked level, aliased `e`. */
  private searchConditions(workspaceId: string, filter: EntityMatchFilter) {
    // The records listed are roots, so a title is in the catalogs of the entity that holds it
    const titled = this.reachCondition(withoutImpliedReach(filter), 'v', 'v.entity_id');
    const conditions = [
      'e.workspace_id = ?',
      'e.entity_type_id = ?',
      filter.level === 'variant'
        ? `e.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entity below
            WHERE below.workspace_id = e.workspace_id AND below.parent_id = e.id)`
        : 'e.parent_id IS NULL'
    ];
    const params: unknown[] = [workspaceId, filter.entity_type_id];
    if (filter.ids !== undefined) {
      conditions.push('e.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(filter.ids));
    }
    if (filter.in_catalogs !== undefined) {
      const members = this.memberOf(workspaceId, filter.in_catalogs, 'e.id');
      conditions.push(members.sql);
      params.push(...members.params);
    }
    for (const catalogs of filter.within_catalogs ?? []) {
      const members = this.memberOf(workspaceId, catalogs, 'e.id');
      conditions.push(members.sql);
      params.push(...members.params);
    }
    const asked = (filter.filter?.conditions ?? []).map(one =>
      this.conditionPart(workspaceId, filter, one)
    );
    if (asked.length > 0) {
      const joined = asked.map(one => `(${one.sql})`);
      conditions.push(
        filter.filter?.match === 'any' ? `(${joined.join(' OR ')})` : joined.join(' AND ')
      );
      params.push(...asked.flatMap(one => one.params));
    }
    const { completeness_channel, completeness_locale } = filter;
    const score =
      completeness_channel === undefined || completeness_locale === undefined
        ? null
        : this.score(completeness_channel, completeness_locale);
    const signal = signalSearchOf(filter);
    const signalRows = signal === null ? null : this.signalRows(workspaceId, signal, filter);
    return { where: conditions.join(' AND '), params, titled, score, signal, signalRows };
  }

  async countFacets(workspaceId: string, filter: EntityMatchFilter, facetIds: readonly string[]) {
    const facets: Record<string, FacetValue[]> = {};
    // Most facets are counted over the same records, so those are worked out once and listed
    const matches = new Map<string, string>();
    const matching = (counted: EntityMatchFilter) => {
      const key = JSON.stringify(counted.filter ?? null);
      const known = matches.get(key);
      if (known !== undefined) return known;
      const search = this.searchConditions(workspaceId, counted);
      const ids = this.get<{ ids: string }>(
        `SELECT json_group_array(e.id) AS ids FROM entity e WHERE ${search.where}`,
        search.params
      )!.ids;
      matches.set(key, ids);
      return ids;
    };
    // Without anything to narrow by, listing every record would cost more than it saves
    const narrowed =
      filter.in_catalogs !== undefined ||
      filter.within_catalogs !== undefined ||
      (filter.filter?.conditions.length ?? 0) > 0;
    for (const facetId of facetIds) {
      const counted = withoutFacet(filter, facetId);
      const { where, params } = narrowed
        ? {
            where: 'e.workspace_id = ? AND e.id IN (SELECT value FROM json_each(?))',
            params: [workspaceId, matching(counted)]
          }
        : this.searchConditions(workspaceId, counted);
      facets[facetId] = this.facetRows(workspaceId, counted, facetId, where, params);
    }
    return facets;
  }

  private facetRows(
    workspaceId: string,
    filter: EntityMatchFilter,
    facetId: string,
    where: string,
    params: unknown[]
  ) {
    const count = (sql: string, all: unknown[]) =>
      this.all(sql, all, row => ({
        value: row['value'] as string,
        count: row['count'] as number
      }));
    if (facetId === 'status' || facetId === 'family') {
      const column = facetId === 'status' ? 'e.status' : 'e.family_id';
      return count(
        `SELECT ${column} AS value, COUNT(*) AS count FROM entity e WHERE ${where}
         GROUP BY ${column} ORDER BY count DESC, value`,
        params
      );
    }
    if (facetId === 'category') {
      const membership = this.membershipCondition(
        workspaceId,
        membershipOf(filter),
        'ec.workspace_id',
        'ec.entity_id'
      );
      return count(
        `WITH RECURSIVE
           tree(root_id, id) AS (
             SELECT e.id, e.id FROM entity e WHERE ${where}
             UNION ALL SELECT t.root_id, c.id FROM entity c JOIN tree t ON c.parent_id = t.id
               WHERE c.workspace_id = ?),
           placed(root_id, category_id) AS (
             SELECT t.root_id, ec.category_id FROM tree t
               JOIN entity_category ec ON ec.workspace_id = ? AND ec.entity_id = t.id ${membership.sql}
             UNION SELECT p.root_id, k.parent_id FROM placed p
               JOIN category k ON k.workspace_id = ? AND k.id = p.category_id
               WHERE k.parent_id IS NOT NULL)
         SELECT category_id AS value, COUNT(*) AS count FROM placed
         GROUP BY category_id ORDER BY count DESC, value`,
        [...params, workspaceId, workspaceId, ...membership.params, workspaceId]
      );
    }
    const scope = this.scopeCondition(workspaceId, facetPlace(filter));
    const membership = this.membershipCondition(
      workspaceId,
      membershipOf(filter),
      's.workspace_id',
      's.entity_id'
    );
    const reach = this.reachCondition(withoutImpliedReach(filter), 's', 's.entity_id', workspaceId);
    const family = this.inFamily(facetId);
    return count(
      `SELECT s.value_key AS value, COUNT(DISTINCT s.root_id) AS count FROM search_value s
       WHERE s.workspace_id = ? AND s.attribute_id = ? AND s.value_key <> ''
         ${scope.sql} ${membership.sql} ${reach.sql}
         AND s.root_id IN (SELECT e.id FROM entity e WHERE ${where} AND ${family.sql})
       GROUP BY s.value_key ORDER BY count DESC, value`,
      [
        workspaceId,
        facetId,
        ...scope.params,
        ...membership.params,
        ...reach.params,
        ...params,
        ...family.params
      ]
    );
  }

  async countVariantsInCategories(
    workspaceId: string,
    filter: { category_ids: readonly string[] } & Pick<EntityMatchFilter, 'in_catalogs'>
  ) {
    const membership = this.membershipCondition(workspaceId, filter, 'en.workspace_id', 'en.id');
    const rows = await this.all(
      `WITH RECURSIVE c(id) AS (SELECT value FROM json_each(?)
         UNION SELECT k.id FROM category k JOIN c ON k.parent_id = c.id WHERE k.workspace_id = ?)
       SELECT COUNT(DISTINCT en.id) AS total FROM entity_category ec
       JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
       WHERE ec.workspace_id = ? AND en.parent_id IS NOT NULL
         AND ec.category_id IN (SELECT id FROM c) ${membership.sql}`,
      [JSON.stringify(filter.category_ids), workspaceId, workspaceId, ...membership.params],
      row => Number(row['total'])
    );
    return rows[0] ?? 0;
  }

  async searchEntityIds(workspaceId: string, filter: EntityMatchFilter) {
    const { where, params } = this.searchConditions(workspaceId, filter);
    return this.all(
      `SELECT e.id FROM entity e WHERE ${where} ORDER BY e.id`,
      params,
      row => row['id'] as string
    );
  }

  /** The first active text value of each entity that has one: title attribute, then key attributes. */
  private titlesOf(
    workspaceId: string,
    ids: readonly string[],
    reach: { sql: string; params: string[] },
    preferredLocale?: string,
    scope?: TitleScope
  ) {
    const locales = scope && JSON.stringify([...scope.locales, '']);
    const titles = new Map<string, string>();
    if (ids.length === 0) return titles;
    const values = this.all(
      `SELECT v.entity_id, json_extract(v.value, '$') AS value FROM value_candidate v
       JOIN attribute a ON a.workspace_id = v.workspace_id AND a.id = v.attribute_id
       JOIN entity en ON en.workspace_id = v.workspace_id AND en.id = v.entity_id
       LEFT JOIN entity_type_title_attribute ta ON ta.workspace_id = en.workspace_id
         AND ta.entity_type_id = en.entity_type_id AND ta.attribute_id = v.attribute_id
       WHERE v.workspace_id = ? AND v.state = 'active' AND json_type(v.value) = 'text'
         AND ${this.notHidden('v')}
         AND v.entity_id IN (SELECT value FROM json_each(?))
         ${reach.sql}
         ${
           scope === undefined
             ? ''
             : `AND v.locale IN (SELECT value FROM json_each(?)) AND v.channel IN ('', ?)
                AND v.catalog IN ('', ?)`
         }
       ORDER BY (ta.attribute_id IS NOT NULL) ASC, a.key_attribute ASC, a.sort_order DESC, a.code DESC,
         ${
           scope === undefined
             ? '(v.locale = ?) ASC, v.locale DESC, v.channel DESC'
             : `(SELECT MIN(key) FROM json_each(?) WHERE value = v.locale) DESC, v.channel ASC,
                v.catalog ASC`
         }, v.source DESC`,
      [
        workspaceId,
        JSON.stringify(ids),
        ...reach.params,
        ...(scope === undefined
          ? [preferredLocale ?? null]
          : [locales!, scope.channel, scope.catalog, locales!])
      ],
      row => row
    );
    // Rows come in reverse order, so the first by key order is written last and wins
    for (const row of values) titles.set(row['entity_id'] as string, row['value'] as string);
    return titles;
  }

  async entityTitles(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'> & { scope?: TitleScope | undefined }
  ) {
    const reach = this.reachCondition(filter, 'v', 'v.entity_id');
    return this.titlesOf(workspaceId, ids, reach, undefined, filter.scope);
  }

  async quickSearchEntities(workspaceId: string, filter: QuickSearchFilter) {
    const pattern = likePattern(filter.q);
    const reach = this.reachCondition(filter, 's', 's.entity_id');
    // From the entity `e` up to its root
    const ancestors = `WITH RECURSIVE a(id, parent_id) AS (
      SELECT e.id, e.parent_id
      UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
        WHERE p.workspace_id = e.workspace_id)`;
    const inCatalogs =
      filter.in_catalogs === undefined ? '' : `AND ${inCatalogsSql('e.workspace_id', 'e.id')}`;
    const rows = this.all(
      `WITH
       hit(entity_id, kind, source, locale, text) AS (
         SELECT * FROM (SELECT s.entity_id, 'value', s.attribute_id, s.locale, s.text
           FROM search_text CROSS JOIN search_value s ON s.id = search_text.rowid
           JOIN attribute t ON t.workspace_id = s.workspace_id AND t.id = s.attribute_id
           WHERE search_text MATCH ? AND s.workspace_id = ? AND t.archived = 0
             AND ${this.notHidden('s')} ${reach.sql}
           LIMIT ?)
         UNION ALL
         SELECT x.entity_id, 'identifier', x.system, '', x.id FROM external_identifier x
           WHERE x.workspace_id = ? AND x.id LIKE ? ESCAPE '\\'
         UNION ALL
         SELECT i.id, 'id', NULL, '', i.id FROM entity i WHERE i.workspace_id = ? AND i.id = ?
         UNION ALL
         SELECT m.into_id, 'id', NULL, '', m.merged_id FROM entity_merge m
           WHERE m.workspace_id = ? AND m.merged_id = ?),
       scored AS (
         SELECT hit.*, CASE WHEN lower(text) = lower(?) THEN 0
             WHEN text LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END AS score
         FROM hit),
       best AS (
         SELECT scored.*, ROW_NUMBER() OVER (
             PARTITION BY entity_id ORDER BY score, kind, length(text), locale, source) AS place
         FROM scored)
       SELECT e.id, e.entity_type_id, b.kind, b.source, b.locale, b.text,
         (${ancestors} SELECT id FROM a WHERE parent_id IS NULL) AS root_id
       FROM best b CROSS JOIN entity e
       WHERE e.workspace_id = ? AND e.id = b.entity_id AND b.place = 1 ${inCatalogs}
       ORDER BY b.score, e.parent_id IS NOT NULL, e.id LIMIT ?`,
      [
        ftsPhrase(filter.q),
        workspaceId,
        ...reach.params,
        QUICK_SEARCH_CANDIDATES,
        workspaceId,
        pattern,
        workspaceId,
        filter.q,
        workspaceId,
        filter.q,
        filter.q,
        pattern.slice(1),
        workspaceId,
        ...(filter.in_catalogs === undefined ? [] : [JSON.stringify(filter.in_catalogs)]),
        filter.limit
      ],
      row => row
    );
    const titles = this.titlesOf(
      workspaceId,
      [...new Set(rows.map(row => row['root_id'] as string))],
      this.reachCondition(filter, 'v', 'v.entity_id')
    );
    return rows.map(row => ({
      id: row['id'] as string,
      root_id: row['root_id'] as string,
      entity_type_id: row['entity_type_id'] as string,
      title: titles.get(row['root_id'] as string) ?? null,
      match: {
        kind: row['kind'] as QuickSearchRow['match']['kind'],
        source: row['source'] as string | null,
        locale: row['locale'] as string,
        text: row['text'] as string
      }
    }));
  }

  async searchEntities(workspaceId: string, filter: EntitySearchFilter) {
    const { where, params, titled, score, signal, signalRows } = this.searchConditions(
      workspaceId,
      filter
    );
    // The worst latest value among the record and its variants, for sorting and showing
    const numeric = signal !== null && signal.kind !== 'listing_status';
    const worst = numeric && isHigherWorse(signal.kind) ? 'MAX' : 'MIN';
    const joined = numeric && signalRows !== null;
    const signalJoin = joined
      ? `LEFT JOIN (SELECT r.root_id AS root_id, ${worst}(r.value_number) AS signal
           FROM ${signalRows.sql} r GROUP BY r.root_id) sg ON sg.root_id = e.id`
      : '';
    const signalParams = joined ? signalRows.params : [];
    const sorted = joined && signal.sort !== undefined;
    const direction = signal?.sort === 'desc' ? 'DESC' : 'ASC';
    const pageOrder = sorted
      ? `signal IS NULL, signal ${direction}, created_at, id`
      : 'created_at, id';
    const outerOrder = sorted
      ? `page.signal IS NULL, page.signal ${direction}, e.created_at, e.id`
      : 'e.created_at, e.id';
    // The matches are worked out once, then counted and paged
    const rows = this.all(
      `WITH matched AS MATERIALIZED (SELECT e.id, e.created_at, ${joined ? 'sg.signal' : 'NULL'} AS signal
         FROM entity e ${signalJoin} WHERE ${where}),
       page AS (SELECT id, signal, created_at, (SELECT COUNT(*) FROM matched) AS total
         FROM matched ORDER BY ${pageOrder} LIMIT ? OFFSET ?)
       SELECT e.*, f.label AS family_label, ${score?.sql ?? 'NULL'} AS completeness,
         page.signal AS signal, page.total
       FROM page
       JOIN entity e ON e.workspace_id = ? AND e.id = page.id
       JOIN family f ON f.workspace_id = e.workspace_id AND f.id = e.family_id
       ORDER BY ${outerOrder}`,
      [
        ...signalParams,
        ...params,
        filter.limit,
        filter.offset,
        ...(score?.params ?? []),
        workspaceId
      ],
      row => row
    );
    // A page past the end has no row to carry the total
    let total = (rows[0]?.['total'] as number | undefined) ?? 0;
    if (rows.length === 0 && filter.offset > 0) {
      total = this.get<{ total: number }>(
        `SELECT COUNT(*) AS total FROM entity e WHERE ${where}`,
        params
      )!.total;
    }

    const titles = this.titlesOf(
      workspaceId,
      rows.map(row => row['id'] as string),
      titled,
      filter.locale
    );

    return {
      total,
      items: rows.map(({ family_label, completeness, signal: worstSignal, ...row }) => ({
        entity: mapEntity(row),
        family_label: family_label as string,
        title: titles.get(row['id'] as string) ?? null,
        completeness: completeness === null ? null : Number(completeness),
        signal: worstSignal === null ? null : Number(worstSignal)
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

  async getEntityForUpdate(workspaceId: string, id: string) {
    return this.getEntity(workspaceId, id);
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
    if (entity.status === 'archived') this.keepArchiveRecord(entity);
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
    if (result.changes === 1) this.keepArchiveRecord(update);
    return result.changes === 1;
  }

  /** A record holds when it was archived for as long as it is. */
  private keepArchiveRecord(
    entity: Pick<EntityDb, 'id' | 'workspace_id' | 'status' | 'updated_at'>
  ) {
    if (entity.status === 'archived') {
      this.run(
        `INSERT INTO entity_archive (entity_id, workspace_id, archived_at) VALUES (?, ?, ?)
         ON CONFLICT (entity_id) DO NOTHING`,
        [entity.id, entity.workspace_id, entity.updated_at.toISOString()]
      );
    } else {
      this.run('DELETE FROM entity_archive WHERE workspace_id = ? AND entity_id = ?', [
        entity.workspace_id,
        entity.id
      ]);
    }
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
      'search_value',
      'outdated_translation',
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
