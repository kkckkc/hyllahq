import { catalogsOfRecords, memberOfCatalogs } from './postgresCatalogMembership';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type postgres from 'postgres';
import type {
  CatalogChangesDb,
  CatalogDb,
  CatalogMarketDb,
  CatalogsDatabase,
  CatalogSettingDb,
  CatalogTypeCountDb,
  CatalogValueDb,
  NewCatalogDb,
  OverrideDb
} from './catalogsDatabase';

export class PostgresCatalogsDatabase extends PostgresDatabaseBase implements CatalogsDatabase {
  private json(criteria: CatalogDb['criteria']) {
    return criteria === null ? null : this.sql.json(criteria as postgres.JSONValue);
  }

  private catalogs() {
    return this.sql`SELECT c.*,
        ARRAY(SELECT l.locale_code FROM catalog_locale l
          WHERE l.workspace_id = c.workspace_id AND l.catalog_code = c.code
          ORDER BY l.locale_code) AS locale_codes,
        ARRAY(SELECT m.currency_code FROM catalog_currency m
          WHERE m.workspace_id = c.workspace_id AND m.catalog_code = c.code
          ORDER BY m.currency_code) AS currency_codes
      FROM catalog c`;
  }

  /** What a catalog has because of its conditions: what they placed, and what is kept out of them. */
  private ofConditions() {
    return this.sql`(by_rule OR (NOT included AND EXISTS (SELECT 1 FROM catalog c
      WHERE c.workspace_id = catalog_entity.workspace_id AND c.code = catalog_entity.catalog_code
        AND c.criteria IS NOT NULL)))`;
  }

  async listCatalogs(workspaceId: string) {
    return await this.sql<CatalogDb[]>`
      ${this.catalogs()} WHERE c.workspace_id = ${workspaceId} ORDER BY c.code
    `.catch(normalizePostgresError);
  }

  async getCatalog(workspaceId: string, code: string) {
    const rows = await this.sql<CatalogDb[]>`
      ${this.catalogs()} WHERE c.workspace_id = ${workspaceId} AND c.code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async getCatalogForAssignment(workspaceId: string, code: string) {
    const rows = await this.sql<CatalogDb[]>`
      ${this.catalogs()} WHERE c.workspace_id = ${workspaceId} AND c.code = ${code}
      FOR KEY SHARE OF c
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createCatalog(catalog: NewCatalogDb) {
    const { locale_codes: _locales, currency_codes: _currencies, ...row } = catalog;
    await this.sql`INSERT INTO catalog ${this.sql({
      ...row,
      criteria: this.json(catalog.criteria ?? null),
      country: catalog.country ?? null,
      size_system: catalog.size_system ?? null
    })}`.catch(normalizePostgresError);
    await this.addMarket(catalog.workspace_id, catalog.code, catalog);
  }

  private async addMarket(
    workspaceId: string,
    code: string,
    { locale_codes = [], currency_codes = [] }: Partial<CatalogMarketDb>
  ) {
    for (const locale of new Set(locale_codes)) {
      await this.sql`
        INSERT INTO catalog_locale (workspace_id, catalog_code, locale_code)
        VALUES (${workspaceId}, ${code}, ${locale})
      `.catch(normalizePostgresError);
    }
    for (const currency of new Set(currency_codes)) {
      await this.sql`
        INSERT INTO catalog_currency (workspace_id, catalog_code, currency_code)
        VALUES (${workspaceId}, ${code}, ${currency})
      `.catch(normalizePostgresError);
    }
  }

  async updateCatalog(workspaceId: string, code: string, changes: CatalogChangesDb) {
    const result = await this.sql`
      UPDATE catalog SET label = ${changes.label}, criteria = ${this.json(changes.criteria)},
        country = ${changes.country}, size_system = ${changes.size_system}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    if (result.count !== 1) return false;
    await this.sql`
      DELETE FROM catalog_locale WHERE workspace_id = ${workspaceId} AND catalog_code = ${code}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM catalog_currency WHERE workspace_id = ${workspaceId} AND catalog_code = ${code}
    `.catch(normalizePostgresError);
    await this.addMarket(workspaceId, code, changes);
    return true;
  }

  async isCatalogInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM channel WHERE workspace_id = ${workspaceId} AND catalog_code = ${code})
      OR EXISTS (
        SELECT 1 FROM category_tree WHERE workspace_id = ${workspaceId} AND catalog_code = ${code})
      OR EXISTS (
        SELECT 1 FROM catalog_entity WHERE workspace_id = ${workspaceId} AND catalog_code = ${code}
          AND NOT ${this.ofConditions()})
      OR EXISTS (
        SELECT 1 FROM member_grant_catalog
        WHERE workspace_id = ${workspaceId} AND catalog_code = ${code})
      OR EXISTS (
        SELECT 1 FROM value_candidate WHERE workspace_id = ${workspaceId} AND catalog = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteCatalog(workspaceId: string, code: string) {
    await this.sql`
      DELETE FROM catalog_entity
      WHERE workspace_id = ${workspaceId} AND catalog_code = ${code} AND ${this.ofConditions()}
    `.catch(normalizePostgresError);
    const result = await this.sql`
      DELETE FROM catalog WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async lockAssortment(workspaceId: string, entityId: string) {
    const key = JSON.stringify(['hyllahq.assortment', workspaceId, entityId]);
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.catch(
      normalizePostgresError
    );
  }

  async listEffectiveForEntities(workspaceId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<{ entity_id: string; catalog_code: string }[]>`
      ${catalogsOfRecords(this.sql, workspaceId, entityIds)}
      ORDER BY entity_id, catalog_code
    `.catch(normalizePostgresError))
    ];
  }

  async listOverrides(workspaceId: string, entityIds: readonly string[]) {
    return [
      ...(await this.sql<OverrideDb[]>`
      SELECT entity_id, catalog_code, included, by_rule FROM catalog_entity
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]}::text[])
      ORDER BY entity_id, catalog_code
    `.catch(normalizePostgresError))
    ];
  }

  async setOverride(workspaceId: string, entityId: string, code: string, included: boolean | null) {
    if (included === null) return this.removeFromCatalog(workspaceId, entityId, code);
    const result = await this.sql`
      INSERT INTO catalog_entity (workspace_id, entity_id, catalog_code, created_at, included)
      VALUES (${workspaceId}, ${entityId}, ${code}, ${new Date()}, ${included})
      ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE
      SET included = excluded.included, by_rule = FALSE
      WHERE catalog_entity.included <> excluded.included OR catalog_entity.by_rule
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async listRuleCatalogs(workspaceId: string) {
    return await this.sql<CatalogDb[]>`
      ${this.catalogs()} WHERE c.workspace_id = ${workspaceId} AND c.criteria IS NOT NULL
      ORDER BY c.code
    `.catch(normalizePostgresError);
  }

  async listRuleWorkspaceIds() {
    const rows = await this.sql<{ workspace_id: string }[]>`
      SELECT DISTINCT workspace_id FROM catalog WHERE criteria IS NOT NULL
    `.catch(normalizePostgresError);
    return rows.map(row => row.workspace_id);
  }

  async listSettings(workspaceId: string, code: string) {
    const rows = await this.sql<CatalogSettingDb[]>`
      SELECT ce.entity_id, ce.included, ce.by_rule, e.entity_type_id,
             e.parent_id IS NOT NULL AS variant
      FROM catalog_entity ce
      JOIN entity e ON e.workspace_id = ce.workspace_id AND e.id = ce.entity_id
      WHERE ce.workspace_id = ${workspaceId} AND ce.catalog_code = ${code} ORDER BY ce.entity_id
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async placeByRule(workspaceId: string, entityId: string, code: string, at: Date) {
    const result = await this.sql`
      INSERT INTO catalog_entity (workspace_id, entity_id, catalog_code, created_at, by_rule)
      VALUES (${workspaceId}, ${entityId}, ${code}, ${at}, TRUE)
      ON CONFLICT (workspace_id, entity_id, catalog_code) DO NOTHING
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async removeByRule(workspaceId: string, entityId: string, code: string) {
    const result = await this.sql`
      DELETE FROM catalog_entity
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} AND catalog_code = ${code}
        AND by_rule
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async markByRule(
    workspaceId: string,
    code: string,
    entityIds: readonly string[],
    byRule: boolean
  ) {
    await this.sql`
      UPDATE catalog_entity SET by_rule = ${byRule}
      WHERE workspace_id = ${workspaceId} AND catalog_code = ${code} AND included
        AND entity_id = ANY(${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return await this.sql<CatalogDb[]>`
      ${this.catalogs()}
      JOIN catalog_entity ce ON ce.workspace_id = c.workspace_id AND ce.catalog_code = c.code
      WHERE ce.workspace_id = ${workspaceId} AND ce.entity_id = ${entityId} AND ce.included ORDER BY c.code
    `.catch(normalizePostgresError);
  }

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    const rows = await this.sql<{ entity_id: string; catalog_code: string }[]>`
      SELECT entity_id, catalog_code FROM catalog_entity
      WHERE workspace_id = ${workspaceId} AND entity_id = ANY(${[...entityIds]}::text[]) AND included
      ORDER BY entity_id, catalog_code
    `.catch(normalizePostgresError);
    return [...rows];
  }

  async listEntityIds(workspaceId: string, code: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM effective_catalog_entity
      WHERE workspace_id = ${workspaceId} AND catalog_code = ${code} ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  /** That the record `e` is in every one of the sets of catalogs. */
  private withinCatalogs(workspaceId: string, within: readonly (readonly string[])[]) {
    // An empty list would be sent as a parameter, so the conditions are joined into one fragment
    return within.reduce(
      (joined, catalogs) =>
        this
          .sql`${joined} AND ${memberOfCatalogs(this.sql, workspaceId, this.sql`e.id`, catalogs)}`,
      this.sql``
    );
  }

  async countRecords(workspaceId: string, within: readonly (readonly string[])[]) {
    const [row] = await this.sql<{ records: number }[]>`
      SELECT COUNT(*)::int AS records FROM entity e
      WHERE e.workspace_id = ${workspaceId} AND e.status <> 'archived' ${this.withinCatalogs(workspaceId, within)}
    `.catch(normalizePostgresError);
    return row!.records;
  }

  async countByType(workspaceId: string, within: readonly (readonly string[])[]) {
    return await this.sql<CatalogTypeCountDb[]>`
      SELECT e.entity_type_id, COUNT(*) FILTER (WHERE e.parent_id IS NULL)::int AS products,
             COUNT(*) FILTER (WHERE e.parent_id IS NOT NULL)::int AS variants
      FROM entity e
      WHERE e.workspace_id = ${workspaceId} AND e.status <> 'archived'
        ${this.withinCatalogs(workspaceId, within)}
      GROUP BY e.entity_type_id ORDER BY e.entity_type_id
    `.catch(normalizePostgresError);
  }

  async listCatalogValues(workspaceId: string, code: string) {
    return await this.sql<CatalogValueDb[]>`
      SELECT DISTINCT v.entity_id, v.attribute_id, v.locale, v.source LIKE 'rule:%' AS by_rule
      FROM value_candidate v
      JOIN entity e ON e.workspace_id = v.workspace_id AND e.id = v.entity_id
      WHERE v.workspace_id = ${workspaceId} AND v.catalog = ${code} AND v.state = 'active'
        AND e.status <> 'archived' ${this.withinCatalogs(workspaceId, [[code]])}
    `.catch(normalizePostgresError);
  }

  async addToCatalog(workspaceId: string, entityId: string, code: string, createdAt: Date) {
    const result = await this.sql`
      INSERT INTO catalog_entity (workspace_id, catalog_code, entity_id, created_at)
      VALUES (${workspaceId}, ${code}, ${entityId}, ${createdAt})
      ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE
      SET included = TRUE, by_rule = FALSE WHERE NOT catalog_entity.included OR catalog_entity.by_rule
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async removeFromCatalog(workspaceId: string, entityId: string, code: string) {
    const result = await this.sql`
      DELETE FROM catalog_entity
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId} AND catalog_code = ${code}
    `.catch(normalizePostgresError);
    return result.count > 0;
  }
}
