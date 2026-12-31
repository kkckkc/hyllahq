import { isLeftOut } from '../../channels/db/postgresChannelConditions';
import type postgres from 'postgres';
import { DatabaseError } from '../../../db/databaseError';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import { signalSearchOf, type SignalSearch } from './signalSearch';
import { isNegative } from '@hyllahq/api-types/recordFilter';
import { isHigherWorse } from '@hyllahq/api-types/signalsContract';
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
  numericBound,
  type ReadPlace,
  readableIn,
  type SearchAttributeCondition,
  type SearchCondition,
  withoutImpliedReach,
  QUICK_SEARCH_CANDIDATES,
  withoutFacet
} from './entitiesDatabase';
import {
  catalogMembers,
  isAmong,
  memberOfCatalogs
} from '../../catalogs/db/postgresCatalogMembership';
import type { FacetValue } from '@hyllahq/api-types/entitiesContract';
import type { PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';

// JSON is kept in a TEXT column, as in SQLite, so both drivers store the same thing
type EntityTypeRow = Omit<EntityTypeDb, 'asset_roles'> & { asset_roles: string | null };

const toEntityType = (row: EntityTypeRow): EntityTypeDb => ({
  ...row,
  asset_roles: JSON.parse(row.asset_roles ?? '[]')
});

export class PostgresEntitiesDatabase extends PostgresDatabaseBase implements EntitiesDatabase {
  /** The records in the catalogs a filter names, when `reading` looked them up. */
  private members: ReadonlyMap<string, string> = new Map();

  /**
   * This repository for one query with the filter, knowing which records its catalogs hold. A search
   * checks them for the records and again for the values of each condition, and working them out is
   * most of what it costs.
   */
  private async reading(workspaceId: string, filter: EntityMatchFilter) {
    const lists = [
      ...(filter.in_catalogs === undefined ? [] : [filter.in_catalogs]),
      ...(membershipOf(filter).catalogs ?? []),
      ...(filter.value_reach ?? []).flatMap(({ catalogs }) => (catalogs ? [catalogs] : []))
    ];
    const members = new Map<string, string>();
    for (const catalogs of lists) {
      const key = JSON.stringify(catalogs);
      if (!members.has(key)) {
        members.set(key, await catalogMembers(this.sql, workspaceId, catalogs));
      }
    }
    const reader = new PostgresEntitiesDatabase(this.sql);
    reader.members = members;
    return reader;
  }

  /** That the record is in one of the catalogs; see `memberOfCatalogs`. */
  private memberOf(
    workspaceId: string,
    record: postgres.PendingQuery<postgres.Row[]>,
    catalogs: readonly string[] | postgres.PendingQuery<postgres.Row[]>,
    among?: readonly string[]
  ) {
    const known =
      among === undefined && Array.isArray(catalogs)
        ? this.members.get(JSON.stringify(catalogs))
        : undefined;
    return known === undefined
      ? memberOfCatalogs(this.sql, workspaceId, record, catalogs, among)
      : isAmong(this.sql, record, this.sql`SELECT unnest(${known}::text::text[])`);
  }

  async listEntityTypes(workspaceId: string) {
    const rows = await this.sql<EntityTypeRow[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} ORDER BY sort_order, code
    `.catch(normalizePostgresError);
    return rows.map(toEntityType);
  }

  async getEntityType(workspaceId: string, id: string) {
    const rows = await this.sql<EntityTypeRow[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? toEntityType(rows[0]) : null;
  }

  async getEntityTypeByCode(workspaceId: string, code: string) {
    const rows = await this.sql<EntityTypeRow[]>`
      SELECT * FROM entity_type WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ? toEntityType(rows[0]) : null;
  }

  async nextEntityTypeSortOrder(workspaceId: string) {
    const rows = await this.sql<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM entity_type
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows[0]?.next ?? 0;
  }

  async createEntityType(entityType: NewEntityTypeDb) {
    const row = {
      ...entityType,
      labels: this.sql.json(entityType.labels ?? {}),
      icon: entityType.icon ?? null,
      asset_roles: JSON.stringify(entityType.asset_roles ?? [])
    };
    await this.sql`INSERT INTO entity_type ${this.sql(row)}`.catch(normalizePostgresError);
  }

  async updateEntityType(update: EntityTypeUpdateDb) {
    const result = await this.sql`
      UPDATE entity_type SET label = COALESCE(${update.label ?? null}, label),
        labels = COALESCE(${update.labels ? this.sql.json(update.labels) : null}::jsonb, labels),
        sort_order = COALESCE(${update.sort_order ?? null}, sort_order),
        icon = CASE WHEN ${update.icon !== undefined} THEN ${update.icon ?? null} ELSE icon END,
        asset_roles = CASE WHEN ${update.asset_roles !== undefined}
          THEN ${update.asset_roles === undefined ? null : JSON.stringify(update.asset_roles)}
          ELSE asset_roles END,
        can_be_categorized = COALESCE(${update.can_be_categorized ?? null}, can_be_categorized),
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

  async listIdentifierTypes(workspaceId: string, entityTypeId?: string) {
    return await this.sql<IdentifierTypeDb[]>`
      SELECT * FROM entity_type_identifier_type
      WHERE workspace_id = ${workspaceId}
        AND (${entityTypeId ?? null}::text IS NULL OR entity_type_id = ${entityTypeId ?? null})
      ORDER BY entity_type_id, sort_order, code
    `.catch(normalizePostgresError);
  }

  async lockIdentifierType(workspaceId: string, entityTypeId: string, code: string) {
    const rows = await this.sql<IdentifierTypeDb[]>`
      SELECT * FROM entity_type_identifier_type
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId} AND code = ${code}
      FOR KEY SHARE
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>) {
    const { workspace_id, entity_type_id, code, label, format } = identifierType;
    await this.sql`
      INSERT INTO entity_type_identifier_type
        (workspace_id, entity_type_id, code, label, format, sort_order)
      VALUES (${workspace_id}, ${entity_type_id}, ${code}, ${label}, ${format},
        (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM entity_type_identifier_type
         WHERE workspace_id = ${workspace_id} AND entity_type_id = ${entity_type_id}))
    `.catch(normalizePostgresError);
  }

  async updateIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>) {
    const { workspace_id, entity_type_id, code, label, format } = identifierType;
    const result = await this.sql`
      UPDATE entity_type_identifier_type SET label = ${label}, format = ${format}
      WHERE workspace_id = ${workspace_id} AND entity_type_id = ${entity_type_id}
        AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteIdentifierType(workspaceId: string, entityTypeId: string, code: string) {
    const result = await this.sql`
      DELETE FROM entity_type_identifier_type
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async countIdentifierUse(workspaceId: string, entityTypeId: string) {
    const rows = await this.sql<{ system: string; count: number }[]>`
      SELECT i.system, COUNT(DISTINCT i.entity_id)::int AS count FROM external_identifier i
      JOIN entity e ON e.workspace_id = i.workspace_id AND e.id = i.entity_id
      WHERE i.workspace_id = ${workspaceId} AND e.entity_type_id = ${entityTypeId}
      GROUP BY i.system
    `.catch(normalizePostgresError);
    return new Map(rows.map(row => [row.system, row.count]));
  }

  async listPrimaryIdentifiers(workspaceId: string) {
    const rows = await this.sql<PrimaryIdentifierRow[]>`
      SELECT * FROM entity_type_primary_identifier WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
    return rows.map(mapPrimaryIdentifier);
  }

  async setPrimaryIdentifier(
    workspaceId: string,
    entityTypeId: string,
    identifier: PrimaryIdentifier | null
  ) {
    if (identifier === null) {
      await this.sql`
        DELETE FROM entity_type_primary_identifier
        WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
      `.catch(normalizePostgresError);
      return;
    }
    const attributeId = identifier.kind === 'attribute' ? identifier.attribute_id : null;
    const code = identifier.kind === 'identifier_type' ? identifier.code : null;
    await this.sql`
      INSERT INTO entity_type_primary_identifier
        (workspace_id, entity_type_id, attribute_id, identifier_type_code)
      VALUES (${workspaceId}, ${entityTypeId}, ${attributeId}, ${code})
      ON CONFLICT (workspace_id, entity_type_id) DO UPDATE SET
        attribute_id = excluded.attribute_id, identifier_type_code = excluded.identifier_type_code
    `.catch(normalizePostgresError);
  }

  async primaryIdentifiersOf(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'>
  ) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await this.sql<{ id: string; identifier: string | null }[]>`
      SELECT e.id, CASE WHEN p.attribute_id IS NOT NULL THEN
          (SELECT s.text FROM search_value s
           WHERE s.workspace_id = e.workspace_id AND s.entity_id = e.id
             AND s.attribute_id = p.attribute_id
             AND s.locale = '' AND s.catalog = '' AND s.channel = ''
             ${this.reachFilter(workspaceId, filter, this.sql`s`, this.sql`s.entity_id`, ids)}
             AND ${this.inFamily(workspaceId, this.sql`p.attribute_id`)} LIMIT 1)
        ELSE
          (SELECT x.id FROM external_identifier x
           WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id
             AND x.system = p.identifier_type_code
           ORDER BY x.created_at, x.id LIMIT 1)
        END AS identifier
      FROM entity e
      JOIN entity_type_primary_identifier p
        ON p.workspace_id = e.workspace_id AND p.entity_type_id = e.entity_type_id
      WHERE e.workspace_id = ${workspaceId} AND e.id = ANY(${[...ids]}::text[])
    `.catch(normalizePostgresError);
    return new Map(rows.flatMap(row => (row.identifier ? [[row.id, row.identifier]] : [])));
  }

  async listTitleAttributes(workspaceId: string) {
    return await this.sql<TitleAttributeDb[]>`
      SELECT entity_type_id, attribute_id FROM entity_type_title_attribute
      WHERE workspace_id = ${workspaceId}
    `.catch(normalizePostgresError);
  }

  async setTitleAttribute(workspaceId: string, entityTypeId: string, attributeId: string | null) {
    if (attributeId === null) {
      await this.sql`
        DELETE FROM entity_type_title_attribute
        WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
      `.catch(normalizePostgresError);
      return;
    }
    await this.sql`
      INSERT INTO entity_type_title_attribute (workspace_id, entity_type_id, attribute_id)
      VALUES (${workspaceId}, ${entityTypeId}, ${attributeId})
      ON CONFLICT (workspace_id, entity_type_id) DO UPDATE SET attribute_id = excluded.attribute_id
    `.catch(normalizePostgresError);
  }

  async listHiddenAttributes(workspaceId: string) {
    return await this.sql<HiddenAttributeDb[]>`
      SELECT entity_type_id, attribute_id FROM entity_type_hidden_attribute
      WHERE workspace_id = ${workspaceId} ORDER BY entity_type_id, attribute_id
    `.catch(normalizePostgresError);
  }

  async setHiddenAttributes(
    workspaceId: string,
    entityTypeId: string,
    attributeIds: readonly string[]
  ) {
    await this.sql`
      DELETE FROM entity_type_hidden_attribute
      WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
    `.catch(normalizePostgresError);
    for (const attributeId of new Set(attributeIds)) {
      await this.sql`
        INSERT INTO entity_type_hidden_attribute (workspace_id, entity_type_id, attribute_id)
        VALUES (${workspaceId}, ${entityTypeId}, ${attributeId})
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

  async createFamily(family: NewFamilyDb) {
    const row = { ...family, labels: this.sql.json(family.labels ?? {}) };
    await this.sql`INSERT INTO family ${this.sql(row)}`.catch(normalizePostgresError);
  }

  async updateFamily(update: FamilyUpdateDb) {
    const result = await this.sql`
      UPDATE family SET label = ${update.label},
        labels = COALESCE(${update.labels ? this.sql.json(update.labels) : null}::jsonb, labels),
        sort_order = ${update.sort_order},
        updated_at = ${update.updated_at}
      WHERE workspace_id = ${update.workspace_id} AND id = ${update.id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async deleteFamily(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM family_hidden_attribute WHERE workspace_id = ${workspaceId} AND family_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM family_group WHERE workspace_id = ${workspaceId} AND family_id = ${id}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM family WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async listFamilyHiddenAttributes(workspaceId: string) {
    return await this.sql<FamilyHiddenAttributeDb[]>`
      SELECT family_id, attribute_id FROM family_hidden_attribute
      WHERE workspace_id = ${workspaceId} ORDER BY family_id, attribute_id
    `.catch(normalizePostgresError);
  }

  async setFamilyHiddenAttributes(
    workspaceId: string,
    familyId: string,
    attributeIds: readonly string[]
  ) {
    await this.sql`
      DELETE FROM family_hidden_attribute
      WHERE workspace_id = ${workspaceId} AND family_id = ${familyId}
    `.catch(normalizePostgresError);
    for (const attributeId of new Set(attributeIds)) {
      await this.sql`
        INSERT INTO family_hidden_attribute (workspace_id, family_id, attribute_id)
        VALUES (${workspaceId}, ${familyId}, ${attributeId})
      `.catch(normalizePostgresError);
    }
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
    const held = [
      ...(filter.catalog === undefined ? [] : [[filter.catalog]]),
      ...(filter.root_catalog === undefined ? [] : [[filter.root_catalog]]),
      ...(filter.in_catalogs === undefined ? [] : [filter.in_catalogs]),
      ...(filter.within_catalogs ?? [])
    ].reduce(
      (all, catalogs) =>
        this.sql`${all} AND ${this.memberOf(workspaceId, this.sql`entity.id`, catalogs)}`,
      this.sql``
    );
    return this.sql`
      workspace_id = ${workspaceId}
        AND (${filter.entity_type_id ?? null}::text IS NULL
          OR entity_type_id = ${filter.entity_type_id ?? null})
        AND (${filter.family_id ?? null}::text IS NULL OR family_id = ${filter.family_id ?? null})
        AND (${filter.family_ids === undefined} OR family_id = ANY(${[...(filter.family_ids ?? [])]}::text[]))
        AND (${filter.parent_id ?? null}::text IS NULL OR parent_id = ${filter.parent_id ?? null})
        AND (${filter.status ?? null}::text IS NULL OR status = ${filter.status ?? null})
        ${held}
        ${
          filter.channel_conditions === undefined
            ? this.sql``
            : this
                .sql`AND NOT ${isLeftOut(this.sql, workspaceId, filter.channel_conditions, this.sql`entity.id`)}`
        }
      ${
        filter.root_ids === undefined
          ? this.sql``
          : this.sql`AND id IN (
        WITH RECURSIVE m(id) AS (
          SELECT id FROM entity WHERE workspace_id = ${workspaceId} AND parent_id IS NULL
            AND id = ANY(${[...filter.root_ids]}::text[])
          UNION SELECT c.id FROM entity c JOIN m ON c.parent_id = m.id
          WHERE c.workspace_id = ${workspaceId}
        ) SELECT id FROM m)`
      }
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

  async countEntities(workspaceId: string, filter: EntityFilter) {
    const [row] = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total FROM entity
      WHERE ${this.entityConditions(workspaceId, filter)} AND status <> 'archived'
    `.catch(normalizePostgresError);
    return row!.total;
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

  /**
   * The values the user may read, as a condition on `alias`. Values out of reach are left out of
   * matching, counts and titles. Catalog reach applies to the record holding the value.
   */
  private membershipCondition(
    workspaceId: string,
    { in_catalogs, catalogs = [], channels = [] }: Membership,
    record: postgres.PendingQuery<postgres.Row[]>
  ) {
    const lists = [...(in_catalogs === undefined ? [] : [in_catalogs]), ...catalogs];
    const inLists = lists.reduce(
      (all, list) => this.sql`${all} AND ${this.memberOf(workspaceId, record, list)}`,
      this.sql``
    );
    return channels.reduce(
      (all, channel) => this.sql`${all} AND ${this.inChannel(workspaceId, channel, record)}`,
      inLists
    );
  }

  /** That the channel is sent the record: its catalog, if any, has it and its conditions let it through. */
  private inChannel(
    workspaceId: string,
    channel: string,
    record: postgres.PendingQuery<postgres.Row[]>
  ) {
    const catalog = (none: boolean) => this.sql`SELECT h.catalog_code FROM channel h
      WHERE h.workspace_id = ${workspaceId} AND h.code = ${channel}
        AND h.catalog_code ${none ? this.sql`IS NULL` : this.sql`IS NOT NULL`}`;
    return this.sql`((EXISTS (${catalog(true)})
      OR ${this.memberOf(workspaceId, record, catalog(false))})
      AND NOT ${isLeftOut(this.sql, workspaceId, channel, record)})`;
  }

  private reachFilter(
    workspaceId: string,
    filter: Pick<EntityMatchFilter, 'value_reach'>,
    alias: postgres.PendingQuery<postgres.Row[]>,
    record: postgres.PendingQuery<postgres.Row[]>,
    /** The only records asked about, when they are few. */
    among?: readonly string[]
  ) {
    if (filter.value_reach === undefined) return this.sql``;
    const covers = filter.value_reach
      .map(
        grant => this.sql`(TRUE
        ${
          grant.locales === undefined
            ? this.sql``
            : this
                .sql`AND (${alias}.locale = '' OR ${alias}.locale = ANY(${[...grant.locales]}::text[]))`
        }
        ${
          grant.attributes === undefined
            ? this.sql``
            : this.sql`AND ${alias}.attribute_id = ANY(${[...grant.attributes]}::text[])`
        }
        ${
          grant.catalogs === undefined
            ? this.sql``
            : this.sql`AND ${this.memberOf(workspaceId, record, grant.catalogs, among)}`
        })`
      )
      .reduce((all, one) => this.sql`${all} OR ${one}`, this.sql`FALSE`);
    return this.sql`AND (${covers})`;
  }

  /**
   * That the family of the record `e` has the attribute; values of an attribute it does not have
   * are dormant and match nothing. The families are looked up as a set, and `IS TRUE` keeps that from
   * becoming joins: PostgreSQL expects the few or no hidden attributes to rule out nearly every record,
   * and then plans the rest of the query for one.
   */
  private inFamily(workspaceId: string, attributeId: string | ReturnType<typeof this.sql>) {
    return this.sql`(e.family_id IN (SELECT f.id FROM family f
      WHERE f.workspace_id = ${workspaceId}
        AND EXISTS (SELECT 1 FROM attribute_group_member m
          WHERE m.workspace_id = f.workspace_id AND m.attribute_id = ${attributeId} AND (
            m.group_id IN (SELECT fg.group_id FROM family_group fg
              WHERE fg.workspace_id = f.workspace_id AND fg.family_id = f.id)
            OR m.group_id IN (SELECT tg.group_id FROM entity_type_group tg
              WHERE tg.workspace_id = f.workspace_id AND tg.entity_type_id = f.entity_type_id)))
        AND NOT EXISTS (SELECT 1 FROM entity_type_hidden_attribute ha
          WHERE ha.workspace_id = f.workspace_id AND ha.entity_type_id = f.entity_type_id
            AND ha.attribute_id = ${attributeId})
        AND NOT EXISTS (SELECT 1 FROM family_hidden_attribute fh
          WHERE fh.workspace_id = f.workspace_id AND fh.family_id = f.id
            AND fh.attribute_id = ${attributeId}))) IS TRUE`;
  }

  /** That neither the entity type nor the family of the row's record hides the attribute of the row. */
  private notHidden(row: ReturnType<typeof this.sql>) {
    return this.sql`NOT EXISTS (SELECT 1 FROM entity he
      JOIN entity_type_hidden_attribute ha ON ha.workspace_id = he.workspace_id
        AND ha.entity_type_id = he.entity_type_id
      WHERE he.workspace_id = ${row}.workspace_id AND he.id = ${row}.entity_id
        AND ha.attribute_id = ${row}.attribute_id)
      AND NOT EXISTS (SELECT 1 FROM entity he
      JOIN family_hidden_attribute fh ON fh.workspace_id = he.workspace_id
        AND fh.family_id = he.family_id
      WHERE he.workspace_id = ${row}.workspace_id AND he.id = ${row}.entity_id
        AND fh.attribute_id = ${row}.attribute_id)`;
  }

  /**
   * That the row `s` is what the asked locale and channel read on its entity: its own value at
   * them or for the catalog of the channel, or one without locale, channel or catalog that nothing
   * more specific replaces.
   */
  private scopeCondition(workspaceId: string, { locale, channel }: ReadPlace) {
    if (locale === undefined && channel === undefined) return this.sql``;
    const none = this.sql`FALSE`;
    // The catalog the channel is in, which is the same for every row
    const catalog = this.sql`COALESCE((SELECT h.catalog_code FROM channel h
      WHERE h.workspace_id = ${workspaceId} AND h.code = ${channel ?? ''}), '')`;
    const betterLocale =
      locale === undefined
        ? none
        : this.sql`(s.locale = '' AND o.locale = ${locale} AND ${
            channel === undefined
              ? this.sql`o.channel = s.channel AND o.catalog = s.catalog`
              : this.sql`o.channel IN (${channel}, '') AND o.catalog IN (${catalog}, '')`
          })`;
    const betterScope =
      channel === undefined
        ? none
        : this.sql`(o.locale = s.locale AND s.channel = '' AND (o.channel = ${channel}
            OR (s.catalog = '' AND o.catalog <> '' AND o.catalog = ${catalog})))`;
    return this.sql`
      ${locale === undefined ? this.sql`` : this.sql`AND s.locale IN (${locale}, '')`}
      ${
        channel === undefined
          ? this.sql``
          : this.sql`AND s.channel IN (${channel}, '') AND s.catalog IN (${catalog}, '')`
      }
      AND NOT EXISTS (SELECT 1 FROM search_value o
        WHERE o.workspace_id = s.workspace_id AND o.entity_id = s.entity_id
          AND o.attribute_id = s.attribute_id AND (${betterLocale} OR ${betterScope}))`;
  }

  /**
   * The ids of the records that show one of the values `held` gives, as rows of `id`, `attribute_id`,
   * `locale`, `catalog` and `channel`: those that hold it, and the variants below them down to one with a
   * value of its own that is read instead, as `resolveValue` does.
   */
  private inheriting(
    workspaceId: string,
    held: ReturnType<typeof this.sql>,
    { locale, channel }: ReadPlace
  ) {
    return this.sql`(WITH RECURSIVE h(id, attribute_id, locale, catalog, channel) AS (
        ${held}
        UNION SELECT c.id, h.attribute_id, h.locale, h.catalog, h.channel
          FROM h JOIN entity c ON c.parent_id = h.id
          WHERE c.workspace_id = ${workspaceId} AND NOT EXISTS (SELECT 1 FROM search_value o
            WHERE o.workspace_id = ${workspaceId} AND o.entity_id = c.id
              AND o.attribute_id = h.attribute_id
              AND o.locale IN (${locale === undefined ? this.sql`h.locale` : this.sql`${locale}`}, '')
              AND ${
                channel === undefined
                  ? this.sql`o.channel IN (h.channel, '') AND o.catalog IN (h.catalog, '')`
                  : this.sql`o.channel IN (${channel}, '') AND o.catalog IN (COALESCE(
                      (SELECT ch.catalog_code FROM channel ch
                        WHERE ch.workspace_id = ${workspaceId} AND ch.code = ${channel}), ''), '')`
              }))
      SELECT id FROM h)`;
  }

  /** How many entries the value of the row `s` has; an empty one has a row as well. */
  private entriesOfValue() {
    return this.sql`SELECT COUNT(*) FROM search_value x
      WHERE x.workspace_id = s.workspace_id AND x.entity_id = s.entity_id
        AND x.attribute_id = s.attribute_id AND x.locale = s.locale
        AND x.catalog = s.catalog AND x.channel = s.channel`;
  }

  /** That the indexed value `s` is what the condition, or the one it is the opposite of, asks. */
  private valueTest(condition: SearchAttributeCondition) {
    const none = this.sql``;
    switch (condition.op) {
      case 'any_of':
      case 'none_of':
        return this.sql`s.value_key = ANY(${[...condition.values]}::text[])`;
      case 'is_empty':
      case 'is_not_empty':
        // An empty value is indexed as such
        return this.sql`(s.value_key IS NULL OR s.value_key <> '')`;
      case 'range': {
        const { min, max } = condition;
        if (min === undefined && max === undefined) return this.sql`FALSE`;
        const atLeast = min === undefined ? null : numericBound(min);
        const atMost = max === undefined ? null : numericBound(max);
        return this.sql`TRUE ${
          min === undefined
            ? none
            : atLeast === null
              ? this.sql`AND s.value_key >= ${min} AND s.value_key <> ''`
              : this.sql`AND s.number >= ${atLeast}`
        } ${
          max === undefined
            ? none
            : atMost === null
              ? this.sql`AND s.value_key <= ${max} AND s.value_key <> ''`
              : this.sql`AND s.number <= ${atMost}`
        }`;
      }
      case 'contains':
      case 'not_contains':
        return this.sql`s.text ILIKE ${likePattern(condition.text)}`;
      case 'at_least':
      case 'at_most':
        return this
          .sql`s.value_key <> '' AND (${this.entriesOfValue()}) >= ${leastCount(condition)}`;
      case 'equals':
      case 'not_equals': {
        const { keys, number, list } = condition.indexed;
        if (keys.length === 0 && number === null) return this.sql`FALSE`;
        const entries = this.entriesOfValue();
        return this.sql`TRUE ${number === null ? none : this.sql`AND s.number = ${number}`}
          ${keys.length === 0 ? none : this.sql`AND s.value_key = ${keys[0]!}`}
          ${
            list
              ? this.sql`AND (${entries}) = ${keys.length}
                AND (${entries} AND x.value_key = ANY(${[...keys]}::text[])) = ${keys.length}`
              : none
          }`;
      }
    }
  }

  /** That the values of the attribute on the record `e` can be read, so that none is said truly. */
  private readable(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchAttributeCondition
  ) {
    const catalogs = readableIn(filter, condition);
    return catalogs === 'all'
      ? this.sql`TRUE`
      : this.memberOf(workspaceId, this.sql`e.id`, catalogs);
  }

  /**
   * That the record `e`, or a variant below it, holds a matching value; a variant can inherit it.
   * What asks for the opposite holds when none of them does.
   */
  private attributeCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchAttributeCondition
  ) {
    const { attribute_id, locale, channel } = condition;
    const place = { locale, channel };
    const matching = this.sql`FROM search_value s
      WHERE s.workspace_id = ${workspaceId} AND s.attribute_id = ${attribute_id}
        AND ${this.valueTest(condition)}
        ${this.scopeCondition(workspaceId, place)}
        ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`s.entity_id`)}
        ${this.reachFilter(workspaceId, withoutImpliedReach(filter), this.sql`s`, this.sql`s.entity_id`)}`;
    const ids =
      filter.level === 'variant'
        ? this.inheriting(
            workspaceId,
            this
              .sql`SELECT s.entity_id, s.attribute_id, s.locale, s.catalog, s.channel ${matching}`,
            place
          )
        : this.sql`(SELECT s.root_id AS id ${matching})`;
    const family = this.inFamily(workspaceId, attribute_id);
    // Where any condition will do, PostgreSQL would otherwise search the values for each record
    const holds = this.sql`(${isAmong(this.sql, this.sql`e.id`, ids)} AND ${family})`;
    return isNegative(condition)
      ? this.sql`NOT ${holds} AND ${this.readable(workspaceId, filter, condition)}`
      : holds;
  }

  /**
   * That the record `e`, or a variant below it, has a translation into the locale whose source
   * changed after it was made, on the record that holds it or one it inherits from. The set is
   * worked out once for the search, not once for each record.
   */
  private outdatedCondition(workspaceId: string, filter: EntityMatchFilter, locale: string) {
    const outdated = this.sql`FROM outdated_translation o
      WHERE o.workspace_id = ${workspaceId} AND o.locale = ${locale}
        ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`o.entity_id`)}
        ${this.reachFilter(workspaceId, withoutImpliedReach(filter), this.sql`o`, this.sql`o.entity_id`)}`;
    return filter.level === 'variant'
      ? this.sql`e.id IN ${this.inheriting(
          workspaceId,
          this.sql`SELECT o.entity_id, o.attribute_id, o.locale, o.catalog, o.channel ${outdated}`,
          {}
        )}`
      : this.sql`e.id IN (SELECT o.root_id ${outdated})`;
  }

  /**
   * The latest value of the signal of each record and variant below it, as rows of `root_id`,
   * `value_number` and `value_text`, for the roots of the entity type. A variant that is matched
   * itself has only its own signals.
   */
  private signalRows(workspaceId: string, signal: SignalSearch, filter: EntityMatchFilter) {
    const none = this.sql``;
    const { entity_type_id: entityTypeId, signal_reach: reach } = filter;
    const locale =
      signal.locale !== undefined
        ? this.sql`AND s.locale = ${signal.locale}`
        : reach !== undefined
          ? this.sql`AND s.locale = ANY (${['', ...reach]}::text[])`
          : none;
    const tree =
      filter.level === 'variant'
        ? this.sql`SELECT id, id FROM entity
          WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
            AND parent_id IS NOT NULL`
        : this.sql`SELECT id, id FROM entity
          WHERE workspace_id = ${workspaceId} AND entity_type_id = ${entityTypeId}
            AND parent_id IS NULL
        UNION ALL SELECT t.root_id, c.id FROM tree t JOIN entity c ON c.parent_id = t.id
          WHERE c.workspace_id = ${workspaceId}`;
    return this.sql`(WITH RECURSIVE tree(root_id, id) AS (
        ${tree})
      SELECT t.root_id AS root_id, s.value_number AS value_number, s.value_text AS value_text
      FROM tree t JOIN channel_signal s ON s.workspace_id = ${workspaceId}
        AND s.entity_id = t.id AND s.channel_code = ${signal.channel} AND s.kind = ${signal.kind}
        ${locale}
        ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`s.entity_id`)}
      WHERE s.date = (SELECT MAX(d.date) FROM channel_signal d
        WHERE d.workspace_id = s.workspace_id AND d.entity_id = s.entity_id
          AND d.channel_code = s.channel_code AND d.locale = s.locale AND d.kind = s.kind))`;
  }

  /** That the record `e`, or a variant below it, is in one of the categories or one below them. */
  private categoryCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    { op, values }: Extract<SearchCondition, { field: 'category' }>
  ) {
    const placed = this.sql`(WITH RECURSIVE
        c(id) AS (SELECT unnest(${[...values]}::text[])
          UNION SELECT k.id FROM category k
          JOIN c ON k.parent_id = c.id WHERE k.workspace_id = ${workspaceId}),
        placed(id, parent_id) AS (
          SELECT en.id, en.parent_id FROM entity_category ec
            JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
            WHERE ec.workspace_id = ${workspaceId} AND ec.category_id IN (SELECT id FROM c)
            ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`en.id`)}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN placed ON p.id = placed.parent_id
            WHERE p.workspace_id = ${workspaceId})
        SELECT id FROM placed WHERE parent_id IS NULL)`;
    return op === 'any_of'
      ? this.sql`e.id IN ${placed}`
      : this.sql`NOT EXISTS (SELECT 1 FROM ${placed} roots WHERE roots.id = e.id)`;
  }

  /** That the record `e`, with the variants below it, is in no category of the tree. */
  private uncategorizedCondition(workspaceId: string, filter: EntityMatchFilter, tree: string) {
    // Without the check of the tree, one that was deleted would match every record
    return this.sql`EXISTS (SELECT 1 FROM category_tree ct
          WHERE ct.workspace_id = e.workspace_id AND ct.code = ${tree})
        AND NOT EXISTS (SELECT 1 FROM (WITH RECURSIVE placed(id, parent_id) AS (
          SELECT en.id, en.parent_id FROM category c
            JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
            JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
            WHERE c.workspace_id = ${workspaceId} AND c.tree_code = ${tree}
            ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`en.id`)}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN placed ON p.id = placed.parent_id
            WHERE p.workspace_id = ${workspaceId})
        SELECT id FROM placed WHERE parent_id IS NULL) roots WHERE roots.id = e.id)`;
  }

  /** That the record `e`, or a variant below it, has an external identifier in the system, or none. */
  private identifierCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    { op, system }: Extract<SearchCondition, { field: 'identifier' }>
  ) {
    const holders = this.sql`FROM external_identifier xi
            JOIN entity en ON en.workspace_id = xi.workspace_id AND en.id = xi.entity_id
            WHERE xi.workspace_id = ${workspaceId} AND xi.system = ${system}
            ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`en.id`)}`;
    const holding =
      filter.level === 'variant'
        ? this.sql`(SELECT en.id ${holders})`
        : this.sql`(WITH RECURSIVE holder(id, parent_id) AS (
          SELECT en.id, en.parent_id ${holders}
          UNION SELECT p.id, p.parent_id FROM entity p JOIN holder ON p.id = holder.parent_id
            WHERE p.workspace_id = ${workspaceId})
        SELECT id FROM holder WHERE parent_id IS NULL)`;
    return op === 'is_not_empty'
      ? this.sql`e.id IN ${holding}`
      : this.sql`NOT EXISTS (SELECT 1 FROM ${holding} held WHERE held.id = e.id)`;
  }

  /** That the text is in the id, an external identifier or a text value of the record `e`. */
  private textCondition(workspaceId: string, filter: EntityMatchFilter, q: string) {
    const pattern = likePattern(q);
    const reach = this.reachFilter(workspaceId, filter, this.sql`s`, this.sql`s.entity_id`);
    const matching = this.sql`s.text ILIKE ${pattern} AND ${this.notHidden(this.sql`s`)} ${reach}`;
    const holding =
      filter.level === 'variant'
        ? this.inheriting(
            workspaceId,
            this.sql`SELECT s.entity_id, s.attribute_id, s.locale, s.catalog, s.channel
              FROM search_value s WHERE s.workspace_id = ${workspaceId} AND ${matching}`,
            {}
          )
        : this.sql`(SELECT s.entity_id FROM search_value s
            WHERE s.workspace_id = ${workspaceId} AND s.entity_id = s.root_id AND ${matching})`;
    return this.sql`(e.id ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM external_identifier x
          WHERE x.workspace_id = e.workspace_id AND x.entity_id = e.id AND x.id ILIKE ${pattern})
        OR e.id IN ${holding})`;
  }

  /** How complete the record `e` is for a channel and locale. */
  private score(channel: string, locale: string) {
    // No row means nothing is required for the channel and locale, so the record is complete
    return this.sql`COALESCE((SELECT CASE WHEN c.required = 0 THEN 100
          ELSE (c.filled * 100) / c.required END FROM completeness c
        WHERE c.workspace_id = e.workspace_id AND c.entity_id = e.id
          AND c.channel = ${channel} AND c.locale = ${locale}), 100)`;
  }

  private completenessCondition({
    channel,
    locale,
    min = 0,
    max = 100
  }: Extract<SearchCondition, { field: 'completeness' }>) {
    // Below 100 only a record with a row can match, which finds them without scoring each one
    return this.sql`TRUE ${
      max < 100
        ? this.sql`AND EXISTS (SELECT 1 FROM completeness c
        WHERE c.workspace_id = e.workspace_id AND c.entity_id = e.id
          AND c.channel = ${channel} AND c.locale = ${locale}
          AND c.required > 0 AND (c.filled * 100) / c.required <= ${max})`
        : this.sql``
    } ${min > 0 ? this.sql`AND ${this.score(channel, locale)} >= ${min}` : this.sql``}`;
  }

  private signalCondition(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: Extract<SearchCondition, { field: 'signal' }>
  ) {
    const { kind, statuses = [], min, max } = condition;
    if (kind !== 'listing_status' && min === undefined && max === undefined) {
      return this.sql`FALSE`;
    }
    const tests =
      kind === 'listing_status'
        ? this.sql`r.value_text = ANY (${[...statuses]}::text[])`
        : this.sql`TRUE ${min === undefined ? this.sql`` : this.sql`AND r.value_number >= ${min}`}
            ${max === undefined ? this.sql`` : this.sql`AND r.value_number <= ${max}`}`;
    return this.sql`e.id IN (SELECT r.root_id
      FROM ${this.signalRows(workspaceId, condition, filter)} r WHERE ${tests})`;
  }

  /** What one condition asks of the record `e`. */
  private conditionPart(
    workspaceId: string,
    filter: EntityMatchFilter,
    condition: SearchCondition
  ) {
    const never = this.sql`FALSE`;
    const oppositeIf = (negative: boolean, part: typeof never) =>
      negative ? this.sql`NOT (${part})` : part;
    switch (condition.field) {
      case 'never':
        return never;
      case 'status':
        return oppositeIf(
          condition.op === 'none_of',
          this.sql`e.status = ANY(${[...condition.values]}::text[])`
        );
      case 'family':
        return oppositeIf(
          condition.op === 'none_of',
          this.sql`e.family_id = ANY(${[...condition.values]}::text[])`
        );
      case 'catalog':
        return oppositeIf(
          condition.op === 'none_of',
          this.memberOf(workspaceId, this.sql`e.id`, condition.values)
        );
      case 'channel':
        return this.inChannel(workspaceId, condition.channel, this.sql`e.id`);
      case 'category':
        return filter.level === 'variant'
          ? never
          : this.categoryCondition(workspaceId, filter, condition);
      case 'uncategorized':
        return filter.level === 'variant'
          ? never
          : this.uncategorizedCondition(workspaceId, filter, condition.tree);
      case 'identifier':
        return this.identifierCondition(workspaceId, filter, condition);
      case 'attribute':
        return this.attributeCondition(workspaceId, filter, condition);
      case 'text':
        return this.textCondition(workspaceId, filter, condition.text);
      case 'outdated':
        return this.outdatedCondition(workspaceId, filter, condition.locale);
      case 'completeness':
        return this.completenessCondition(condition);
      case 'readiness':
        return this.sql`EXISTS (SELECT 1 FROM readiness_status rs
          WHERE rs.workspace_id = e.workspace_id AND rs.entity_id = e.id
            AND rs.channel = ${condition.channel} AND rs.locale = ${condition.locale}
            AND rs.status = ${condition.value})`;
      case 'signal':
        return this.signalCondition(workspaceId, filter, condition);
    }
  }

  /** What the filter asks of the record `e`, to follow what always holds. */
  private asked(workspaceId: string, filter: EntityMatchFilter) {
    const { match, conditions } = filter.filter ?? { match: 'all', conditions: [] };
    if (conditions.length === 0) return this.sql``;
    const parts = conditions.map(one => this.conditionPart(workspaceId, filter, one));
    return match === 'all'
      ? parts.reduce((all, one) => this.sql`${all} AND (${one})`, this.sql``)
      : this.sql`AND (${parts.reduce(
          (all, one) => this.sql`${all} OR (${one})`,
          this.sql`FALSE`
        )})`;
  }

  /** The conditions of a search over root entities, or those of the asked level, aliased `e`. */
  private searchConditions(workspaceId: string, filter: EntityMatchFilter) {
    // The records listed are roots, so a title is in the catalogs of the entity that holds it
    const titled = (ids: readonly string[]) =>
      this.reachFilter(
        workspaceId,
        withoutImpliedReach(filter),
        this.sql`v`,
        this.sql`v.entity_id`,
        ids
      );
    const { completeness_channel, completeness_locale } = filter;
    const score =
      completeness_channel === undefined || completeness_locale === undefined
        ? this.sql`NULL`
        : this.score(completeness_channel, completeness_locale);
    const signal = signalSearchOf(filter);
    const signalRows = signal === null ? null : this.signalRows(workspaceId, signal, filter);
    const where = this.sql`
      e.workspace_id = ${workspaceId}
      AND e.entity_type_id = ${filter.entity_type_id}
      ${
        filter.level === 'variant'
          ? this.sql`AND e.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM entity below
        WHERE below.workspace_id = e.workspace_id AND below.parent_id = e.id)`
          : this.sql`AND e.parent_id IS NULL`
      }
      ${
        filter.ids === undefined ? this.sql`` : this.sql`AND e.id = ANY(${[...filter.ids]}::text[])`
      }
      ${
        filter.in_catalogs === undefined
          ? this.sql``
          : this.sql`AND ${this.memberOf(workspaceId, this.sql`e.id`, filter.in_catalogs)}`
      }
      ${(filter.within_catalogs ?? []).reduce(
        (all, catalogs) =>
          this.sql`${all} AND ${this.memberOf(workspaceId, this.sql`e.id`, catalogs)}`,
        this.sql``
      )}
      ${this.asked(workspaceId, filter)}
    `;
    return { where, score, titled, signal, signalRows };
  }

  async countFacets(workspaceId: string, filter: EntityMatchFilter, facetIds: readonly string[]) {
    const reader = await this.reading(workspaceId, filter);
    return reader.facets(workspaceId, filter, facetIds);
  }

  private async facets(
    workspaceId: string,
    filter: EntityMatchFilter,
    facetIds: readonly string[]
  ) {
    // Most facets are counted over the same records, so those are worked out once and listed
    const matches = new Map<string, Promise<string[]>>();
    const matching = (counted: EntityMatchFilter) => {
      const key = JSON.stringify(counted.filter ?? null);
      const known = matches.get(key);
      if (known !== undefined) return known;
      const ids = this.matchingIds(workspaceId, counted);
      matches.set(key, ids);
      return ids;
    };
    // Without anything to narrow by, listing every record would cost more than it saves
    const narrowed =
      filter.in_catalogs !== undefined ||
      filter.within_catalogs !== undefined ||
      (filter.filter?.conditions.length ?? 0) > 0;
    // Each facet is a query of its own, so they are counted side by side
    const counted = await Promise.all(
      facetIds.map(async facetId => {
        const counted = withoutFacet(filter, facetId);
        const where = narrowed
          ? this.sql`e.workspace_id = ${workspaceId}
              AND e.id IN (SELECT unnest(${await matching(counted)}::text[]))`
          : this.searchConditions(workspaceId, counted).where;
        const rows = await this.facetRows(workspaceId, counted, facetId, where);
        return [facetId, [...rows]] as [string, FacetValue[]];
      })
    );
    return Object.fromEntries(counted);
  }

  private async facetRows(
    workspaceId: string,
    filter: EntityMatchFilter,
    facetId: string,
    where: postgres.PendingQuery<postgres.Row[]>
  ) {
    if (facetId === 'status' || facetId === 'family') {
      const column = facetId === 'status' ? this.sql`e.status` : this.sql`e.family_id`;
      return await this.sql<FacetValue[]>`
        SELECT ${column} AS value, COUNT(*)::int AS count FROM entity e WHERE ${where}
        GROUP BY 1 ORDER BY count DESC, value
      `.catch(normalizePostgresError);
    }
    if (facetId === 'category') {
      return await this.sql<FacetValue[]>`
        WITH RECURSIVE
          tree(root_id, id) AS (
            SELECT e.id, e.id FROM entity e WHERE ${where}
            UNION ALL SELECT t.root_id, c.id FROM entity c JOIN tree t ON c.parent_id = t.id
              WHERE c.workspace_id = ${workspaceId}),
          placed(root_id, category_id) AS (
            SELECT t.root_id, ec.category_id FROM tree t
              JOIN entity_category ec
                ON ec.workspace_id = ${workspaceId} AND ec.entity_id = t.id
              ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`ec.entity_id`)}
            UNION SELECT p.root_id, k.parent_id FROM placed p
              JOIN category k ON k.workspace_id = ${workspaceId} AND k.id = p.category_id
              WHERE k.parent_id IS NOT NULL)
        SELECT category_id AS value, COUNT(*)::int AS count FROM placed
        GROUP BY category_id ORDER BY count DESC, value
      `.catch(normalizePostgresError);
    }
    return await this.sql<FacetValue[]>`
      SELECT s.value_key AS value, COUNT(DISTINCT s.root_id)::int AS count FROM search_value s
      WHERE s.workspace_id = ${workspaceId} AND s.attribute_id = ${facetId}
        AND s.value_key <> ''
        ${this.scopeCondition(workspaceId, facetPlace(filter))}
        ${this.membershipCondition(workspaceId, membershipOf(filter), this.sql`s.entity_id`)}
        ${this.reachFilter(workspaceId, withoutImpliedReach(filter), this.sql`s`, this.sql`s.entity_id`)}
        AND s.root_id IN (SELECT e.id FROM entity e WHERE ${where} AND ${this.inFamily(workspaceId, facetId)})
      GROUP BY s.value_key ORDER BY count DESC, value
    `.catch(normalizePostgresError);
  }

  async countVariantsInCategories(
    workspaceId: string,
    filter: { category_ids: readonly string[] } & Pick<EntityMatchFilter, 'in_catalogs'>
  ) {
    const rows = await this.sql<{ total: string }[]>`
      WITH RECURSIVE c(id) AS (SELECT unnest(${[...filter.category_ids]}::text[])
        UNION SELECT k.id FROM category k JOIN c ON k.parent_id = c.id
        WHERE k.workspace_id = ${workspaceId})
      SELECT COUNT(DISTINCT en.id) AS total FROM entity_category ec
      JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
      WHERE ec.workspace_id = ${workspaceId} AND en.parent_id IS NOT NULL
        AND ec.category_id IN (SELECT id FROM c)
        ${this.membershipCondition(workspaceId, filter, this.sql`en.id`)}
    `.catch(normalizePostgresError);
    return Number(rows[0]?.total ?? 0);
  }

  async searchEntityIds(workspaceId: string, filter: EntityMatchFilter) {
    const reader = await this.reading(workspaceId, filter);
    return reader.matchingIds(workspaceId, filter);
  }

  private async matchingIds(workspaceId: string, filter: EntityMatchFilter) {
    const { where } = this.searchConditions(workspaceId, filter);
    const rows = await this.sql<{ id: string }[]>`
      SELECT e.id FROM entity e WHERE ${where} ORDER BY e.id
    `.catch(normalizePostgresError);
    return rows.map(row => row.id);
  }

  /** The first active text value of each entity that has one: title attribute, then key attributes. */
  private async titlesOf(
    workspaceId: string,
    ids: readonly string[],
    reach: ReturnType<typeof this.reachFilter>,
    preferredLocale?: string,
    scope?: TitleScope
  ) {
    const locales = scope && [...scope.locales, ''];
    const inScope =
      scope === undefined
        ? this.sql``
        : this.sql`AND v.locale = ANY(${locales!}::text[]) AND v.channel IN ('', ${scope.channel})
            AND v.catalog IN ('', ${scope.catalog})`;
    const order =
      scope === undefined
        ? this.sql`(v.locale = ${preferredLocale ?? null}::text) DESC, v.locale, v.channel`
        : this.sql`array_position(${locales!}::text[], v.locale), v.channel DESC, v.catalog DESC`;
    const titles = new Map<string, string>();
    if (ids.length === 0) return titles;
    const values = await this.sql<{ entity_id: string; value: string }[]>`
      SELECT DISTINCT ON (v.entity_id) v.entity_id, v.value #>> '{}' AS value
      FROM value_candidate v
      JOIN attribute a ON a.workspace_id = v.workspace_id AND a.id = v.attribute_id
      JOIN entity en ON en.workspace_id = v.workspace_id AND en.id = v.entity_id
      LEFT JOIN entity_type_title_attribute ta ON ta.workspace_id = en.workspace_id
        AND ta.entity_type_id = en.entity_type_id AND ta.attribute_id = v.attribute_id
      WHERE v.workspace_id = ${workspaceId} AND v.state = 'active'
        AND jsonb_typeof(v.value) = 'string' AND ${this.notHidden(this.sql`v`)}
        AND v.entity_id IN ${this.sql([...ids])}
        ${reach} ${inScope}
      ORDER BY v.entity_id, (ta.attribute_id IS NOT NULL) DESC, a.key_attribute DESC,
        a.sort_order, a.code,
        ${order}, v.source
    `.catch(normalizePostgresError);
    for (const row of values) titles.set(row.entity_id, row.value);
    return titles;
  }

  async entityTitles(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'> & { scope?: TitleScope | undefined }
  ) {
    return this.titlesOf(
      workspaceId,
      ids,
      this.reachFilter(workspaceId, filter, this.sql`v`, this.sql`v.entity_id`, ids),
      undefined,
      filter.scope
    );
  }

  async quickSearchEntities(workspaceId: string, filter: QuickSearchFilter) {
    const pattern = likePattern(filter.q);
    // From the entity `e` up to its root
    const ancestors = this.sql`WITH RECURSIVE a(id, parent_id) AS (
      SELECT e.id, e.parent_id
      UNION SELECT p.id, p.parent_id FROM entity p JOIN a ON p.id = a.parent_id
        WHERE p.workspace_id = e.workspace_id)`;
    const inCatalogs =
      filter.in_catalogs === undefined
        ? this.sql``
        : this.sql`AND ${this.memberOf(workspaceId, this.sql`e.id`, filter.in_catalogs)}`;
    const rows = await this.sql<
      {
        id: string;
        entity_type_id: string;
        root_id: string;
        kind: QuickSearchRow['match']['kind'];
        source: string | null;
        locale: string;
        text: string;
      }[]
    >`
      WITH
      hit(entity_id, kind, source, locale, text) AS (
        (SELECT s.entity_id, 'value', s.attribute_id, s.locale, s.text FROM search_value s
          JOIN attribute t ON t.workspace_id = s.workspace_id AND t.id = s.attribute_id
          WHERE s.workspace_id = ${workspaceId} AND s.text ILIKE ${pattern} AND NOT t.archived
            AND ${this.notHidden(this.sql`s`)}
            ${this.reachFilter(workspaceId, filter, this.sql`s`, this.sql`s.entity_id`)}
          LIMIT ${QUICK_SEARCH_CANDIDATES})
        UNION ALL
        SELECT x.entity_id, 'identifier', x.system, '', x.id FROM external_identifier x
          WHERE x.workspace_id = ${workspaceId} AND x.id ILIKE ${pattern}
        UNION ALL
        SELECT i.id, 'id', NULL, '', i.id FROM entity i
          WHERE i.workspace_id = ${workspaceId} AND i.id = ${filter.q}
        UNION ALL
        SELECT m.into_id, 'id', NULL, '', m.merged_id FROM entity_merge m
          WHERE m.workspace_id = ${workspaceId} AND m.merged_id = ${filter.q}),
      scored AS (
        SELECT hit.*, CASE WHEN lower(text) = lower(${filter.q}) THEN 0
            WHEN text ILIKE ${pattern.slice(1)} THEN 1 ELSE 2 END AS score
        FROM hit),
      best AS (
        SELECT DISTINCT ON (entity_id) * FROM scored
        ORDER BY entity_id, score, kind, length(text), locale, source)
      SELECT e.id, e.entity_type_id, b.kind, b.source, b.locale, b.text,
        (${ancestors} SELECT id FROM a WHERE parent_id IS NULL) AS root_id
      FROM best b JOIN entity e ON e.workspace_id = ${workspaceId} AND e.id = b.entity_id
      WHERE TRUE ${inCatalogs}
      ORDER BY b.score, e.parent_id IS NOT NULL, e.id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    const rootIds = [...new Set(rows.map(row => row.root_id))];
    const titles = await this.titlesOf(
      workspaceId,
      rootIds,
      this.reachFilter(workspaceId, filter, this.sql`v`, this.sql`v.entity_id`, rootIds)
    );
    return rows.map(({ id, root_id, entity_type_id, kind, source, locale, text }) => ({
      id,
      root_id,
      entity_type_id,
      title: titles.get(root_id) ?? null,
      match: { kind, source, locale, text }
    }));
  }

  async searchEntities(workspaceId: string, filter: EntitySearchFilter) {
    const reader = await this.reading(workspaceId, filter);
    return reader.search(workspaceId, filter);
  }

  private async search(workspaceId: string, filter: EntitySearchFilter) {
    const { where, score, titled, signal, signalRows } = this.searchConditions(workspaceId, filter);
    // The worst latest value among the record and its variants, for sorting and showing
    const joined = signal !== null && signal.kind !== 'listing_status' && signalRows !== null;
    const worst = joined && isHigherWorse(signal.kind) ? this.sql`MAX` : this.sql`MIN`;
    const signalJoin = joined
      ? this.sql`LEFT JOIN (SELECT r.root_id AS root_id, ${worst}(r.value_number) AS signal
          FROM ${signalRows} r GROUP BY r.root_id) sg ON sg.root_id = e.id`
      : this.sql``;
    const sorted = joined && signal.sort !== undefined;
    const direction = signal?.sort === 'desc' ? this.sql`DESC` : this.sql`ASC`;
    const pageOrder = sorted
      ? this.sql`signal IS NULL, signal ${direction}, created_at, id`
      : this.sql`created_at, id`;
    const outerOrder = sorted
      ? this.sql`page.signal IS NULL, page.signal ${direction}, e.created_at, e.id`
      : this.sql`e.created_at, e.id`;
    // The matches are worked out once, then counted and paged. Left to page as it matches, the
    // planner walks the records in date order and tests them one by one.
    const rows = await this.sql<
      (EntityDb & {
        family_label: string;
        completeness: number | null;
        signal: number | null;
        total: number;
      })[]
    >`
      WITH matched AS MATERIALIZED (
        SELECT e.id, e.created_at, ${joined ? this.sql`sg.signal` : this.sql`NULL::float8`} AS signal
        FROM entity e ${signalJoin} WHERE ${where}),
      page AS (SELECT id, signal, created_at, (SELECT COUNT(*) FROM matched)::int AS total
        FROM matched ORDER BY ${pageOrder} LIMIT ${filter.limit} OFFSET ${filter.offset})
      SELECT e.*, f.label AS family_label, ${score}::int AS completeness, page.signal AS signal,
        page.total FROM page
      JOIN entity e ON e.workspace_id = ${workspaceId} AND e.id = page.id
      JOIN family f ON f.workspace_id = e.workspace_id AND f.id = e.family_id
      ORDER BY ${outerOrder}
    `.catch(normalizePostgresError);
    // A page past the end has no row to carry the total
    let total = rows[0]?.total ?? 0;
    if (rows.length === 0 && filter.offset > 0) {
      const counts = await this.sql<{ total: number }[]>`
        SELECT COUNT(*)::int AS total FROM entity e WHERE ${where}
      `.catch(normalizePostgresError);
      total = counts[0]!.total;
    }

    const ids = rows.map(row => row.id);
    const titles = await this.titlesOf(workspaceId, ids, titled(ids), filter.locale);

    return {
      total,
      items: rows.map(
        ({ family_label, completeness, signal: worstSignal, total: _, ...entity }) => ({
          entity,
          family_label,
          title: titles.get(entity.id) ?? null,
          completeness,
          signal: worstSignal === null ? null : Number(worstSignal)
        })
      )
    };
  }

  async getEntity(workspaceId: string, id: string) {
    const rows = await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getEntityForUpdate(workspaceId: string, id: string) {
    const rows = await this.sql<EntityDb[]>`
      SELECT * FROM entity WHERE workspace_id = ${workspaceId} AND id = ${id} FOR UPDATE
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
    if (entity.status === 'archived') await this.keepArchiveRecord(entity);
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
    if (result.count === 1) await this.keepArchiveRecord(update);
    return result.count === 1;
  }

  /** A record holds when it was archived for as long as it is. */
  private async keepArchiveRecord(
    entity: Pick<EntityDb, 'id' | 'workspace_id' | 'status' | 'updated_at'>
  ) {
    if (entity.status === 'archived') {
      await this.sql`
        INSERT INTO entity_archive (entity_id, workspace_id, archived_at)
        VALUES (${entity.id}, ${entity.workspace_id}, ${entity.updated_at})
        ON CONFLICT (entity_id) DO NOTHING
      `.catch(normalizePostgresError);
    } else {
      await this.sql`
        DELETE FROM entity_archive
        WHERE workspace_id = ${entity.workspace_id} AND entity_id = ${entity.id}
      `.catch(normalizePostgresError);
    }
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
      DELETE FROM search_value WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM outdated_translation WHERE workspace_id = ${workspaceId} AND entity_id = ${id}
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
