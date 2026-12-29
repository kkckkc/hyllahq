import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import { catalogMembers, inCatalogsSql } from './sqliteCatalogMembership';
import type {
  CatalogChangesDb,
  CatalogDb,
  CatalogMarketDb,
  CatalogsDatabase,
  CatalogValueDb,
  NewCatalogDb
} from './catalogsDatabase';

const mapCatalog = (row: Record<string, unknown>): CatalogDb => ({
  ...(row as CatalogDb),
  criteria: JSON.parse((row['criteria'] as string | null) ?? 'null'),
  locale_codes: (JSON.parse(row['locale_codes'] as string) as string[]).sort(),
  currency_codes: (JSON.parse(row['currency_codes'] as string) as string[]).sort(),
  created_at: new Date(row['created_at'] as string)
});

const CATALOGS = `SELECT c.*,
    (SELECT json_group_array(l.locale_code) FROM catalog_locale l
     WHERE l.workspace_id = c.workspace_id AND l.catalog_code = c.code) AS locale_codes,
    (SELECT json_group_array(m.currency_code) FROM catalog_currency m
     WHERE m.workspace_id = c.workspace_id AND m.catalog_code = c.code) AS currency_codes
  FROM catalog c`;

/** What a catalog has because of its conditions: what they placed, and what is kept out of them. */
const OF_CONDITIONS = `(by_rule OR (NOT included AND EXISTS (SELECT 1 FROM catalog c
  WHERE c.workspace_id = catalog_entity.workspace_id AND c.code = catalog_entity.catalog_code
    AND c.criteria IS NOT NULL)))`;

export class SqliteCatalogsDatabase extends SqliteDatabaseBase implements CatalogsDatabase {
  async listCatalogs(workspaceId: string) {
    return this.all(
      `${CATALOGS} WHERE c.workspace_id = ? ORDER BY c.code`,
      [workspaceId],
      mapCatalog
    );
  }

  async getCatalog(workspaceId: string, code: string) {
    return this.get(
      `${CATALOGS} WHERE c.workspace_id = ? AND c.code = ?`,
      [workspaceId, code],
      mapCatalog
    );
  }

  async getCatalogForAssignment(workspaceId: string, code: string) {
    // The assignment transaction already holds the write lock.
    return this.getCatalog(workspaceId, code);
  }

  async createCatalog(catalog: NewCatalogDb) {
    this.run(
      `INSERT INTO catalog (workspace_id, code, label, criteria, country, size_system, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        catalog.workspace_id,
        catalog.code,
        catalog.label,
        catalog.criteria ? JSON.stringify(catalog.criteria) : null,
        catalog.country ?? null,
        catalog.size_system ?? null,
        catalog.created_at.toISOString()
      ]
    );
    this.addMarket(catalog.workspace_id, catalog.code, catalog);
  }

  private addMarket(
    workspaceId: string,
    code: string,
    { locale_codes = [], currency_codes = [] }: Partial<CatalogMarketDb>
  ) {
    for (const locale of new Set(locale_codes)) {
      this.run(
        'INSERT INTO catalog_locale (workspace_id, catalog_code, locale_code) VALUES (?, ?, ?)',
        [workspaceId, code, locale]
      );
    }
    for (const currency of new Set(currency_codes)) {
      this.run(
        'INSERT INTO catalog_currency (workspace_id, catalog_code, currency_code) VALUES (?, ?, ?)',
        [workspaceId, code, currency]
      );
    }
  }

  async updateCatalog(workspaceId: string, code: string, changes: CatalogChangesDb) {
    const result = this.run(
      `UPDATE catalog SET label = ?, criteria = ?, country = ?, size_system = ?
       WHERE workspace_id = ? AND code = ?`,
      [
        changes.label,
        changes.criteria && JSON.stringify(changes.criteria),
        changes.country,
        changes.size_system,
        workspaceId,
        code
      ]
    );
    if (result.changes !== 1) return false;
    for (const table of ['catalog_locale', 'catalog_currency']) {
      this.run(`DELETE FROM ${table} WHERE workspace_id = ? AND catalog_code = ?`, [
        workspaceId,
        code
      ]);
    }
    this.addMarket(workspaceId, code, changes);
    return true;
  }

  async isCatalogInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM channel WHERE workspace_id = ? AND catalog_code = ?)
       OR EXISTS (
         SELECT 1 FROM category_tree WHERE workspace_id = ? AND catalog_code = ?)
       OR EXISTS (
         SELECT 1 FROM catalog_entity WHERE workspace_id = ? AND catalog_code = ? AND NOT ${OF_CONDITIONS})
       OR EXISTS (
         SELECT 1 FROM member_grant_catalog WHERE workspace_id = ? AND catalog_code = ?)
       OR EXISTS (
         SELECT 1 FROM value_candidate WHERE workspace_id = ? AND catalog = ?)`,
      [
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code,
        workspaceId,
        code
      ]
    );
    return row !== null;
  }

  async deleteCatalog(workspaceId: string, code: string) {
    this.run(
      `DELETE FROM catalog_entity WHERE workspace_id = ? AND catalog_code = ? AND ${OF_CONDITIONS}`,
      [workspaceId, code]
    );
    const result = this.run('DELETE FROM catalog WHERE workspace_id = ? AND code = ?', [
      workspaceId,
      code
    ]);
    return result.changes === 1;
  }

  async lockAssortment() {
    // The transaction's BEGIN IMMEDIATE already serializes writes.
  }

  async listEffectiveForEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT r.value AS entity_id, c.code AS catalog_code
       FROM (SELECT DISTINCT value FROM json_each(?)) r CROSS JOIN catalog c
       WHERE c.workspace_id = ?
         AND ${inCatalogsSql('c.workspace_id', 'r.value', '(SELECT c.code AS value)')}
       ORDER BY r.value, c.code`,
      [JSON.stringify(entityIds), workspaceId],
      row => ({
        entity_id: row['entity_id'] as string,
        catalog_code: row['catalog_code'] as string
      })
    );
  }

  async listOverrides(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT entity_id, catalog_code, included, by_rule FROM catalog_entity
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY entity_id, catalog_code`,
      [workspaceId, JSON.stringify(entityIds)],
      row => ({
        entity_id: row['entity_id'] as string,
        catalog_code: row['catalog_code'] as string,
        included: Boolean(row['included']),
        by_rule: Boolean(row['by_rule'])
      })
    );
  }

  async setOverride(workspaceId: string, entityId: string, code: string, included: boolean | null) {
    if (included === null) return this.removeFromCatalog(workspaceId, entityId, code);
    const result = this.run(
      `INSERT INTO catalog_entity (workspace_id, entity_id, catalog_code, created_at, included)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE
       SET included = excluded.included, by_rule = FALSE
       WHERE catalog_entity.included <> excluded.included OR catalog_entity.by_rule`,
      [workspaceId, entityId, code, new Date().toISOString(), Number(included)]
    );
    return result.changes > 0;
  }

  async listRuleCatalogs(workspaceId: string) {
    return this.all(
      `${CATALOGS} WHERE c.workspace_id = ? AND c.criteria IS NOT NULL ORDER BY c.code`,
      [workspaceId],
      mapCatalog
    );
  }

  async listRuleWorkspaceIds() {
    return this.all(
      'SELECT DISTINCT workspace_id FROM catalog WHERE criteria IS NOT NULL',
      [],
      row => row['workspace_id'] as string
    );
  }

  async listSettings(workspaceId: string, code: string) {
    return this.all(
      `SELECT ce.entity_id, ce.included, ce.by_rule, e.entity_type_id,
              e.parent_id IS NOT NULL AS variant
       FROM catalog_entity ce
       JOIN entity e ON e.workspace_id = ce.workspace_id AND e.id = ce.entity_id
       WHERE ce.workspace_id = ? AND ce.catalog_code = ? ORDER BY ce.entity_id`,
      [workspaceId, code],
      row => ({
        entity_id: row['entity_id'] as string,
        entity_type_id: row['entity_type_id'] as string,
        included: Boolean(row['included']),
        by_rule: Boolean(row['by_rule']),
        variant: Boolean(row['variant'])
      })
    );
  }

  async placeByRule(workspaceId: string, entityId: string, code: string, at: Date) {
    return (
      this.run(
        `INSERT INTO catalog_entity (workspace_id, entity_id, catalog_code, created_at, by_rule)
         VALUES (?, ?, ?, ?, TRUE)
         ON CONFLICT (workspace_id, entity_id, catalog_code) DO NOTHING`,
        [workspaceId, entityId, code, at.toISOString()]
      ).changes > 0
    );
  }

  async removeByRule(workspaceId: string, entityId: string, code: string) {
    return (
      this.run(
        `DELETE FROM catalog_entity
         WHERE workspace_id = ? AND entity_id = ? AND catalog_code = ? AND by_rule`,
        [workspaceId, entityId, code]
      ).changes > 0
    );
  }

  async markByRule(
    workspaceId: string,
    code: string,
    entityIds: readonly string[],
    byRule: boolean
  ) {
    this.run(
      `UPDATE catalog_entity SET by_rule = ?
       WHERE workspace_id = ? AND catalog_code = ? AND included
         AND entity_id IN (SELECT value FROM json_each(?))`,
      [Number(byRule), workspaceId, code, JSON.stringify(entityIds)]
    );
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return this.all(
      `${CATALOGS}
       JOIN catalog_entity ce ON ce.workspace_id = c.workspace_id AND ce.catalog_code = c.code
       WHERE ce.workspace_id = ? AND ce.entity_id = ? AND ce.included ORDER BY c.code`,
      [workspaceId, entityId],
      mapCatalog
    );
  }

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT entity_id, catalog_code FROM catalog_entity
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?)) AND included
       ORDER BY entity_id, catalog_code`,
      [workspaceId, JSON.stringify(entityIds)],
      row => ({
        entity_id: row['entity_id'] as string,
        catalog_code: row['catalog_code'] as string
      })
    );
  }

  async listEntityIds(workspaceId: string, code: string) {
    return this.all(
      `SELECT entity_id FROM effective_catalog_entity WHERE workspace_id = ? AND catalog_code = ?
       ORDER BY entity_id`,
      [workspaceId, code],
      row => row['entity_id'] as string
    );
  }

  async countRecords(workspaceId: string, within: readonly (readonly string[])[]) {
    const conditions = within.map(() => 'AND id IN (SELECT value FROM json_each(?))').join(' ');
    return this.get(
      `SELECT COUNT(*) AS records FROM entity
       WHERE workspace_id = ? AND status <> 'archived' ${conditions}`,
      [workspaceId, ...within.map(catalogs => catalogMembers(this.db, workspaceId, catalogs))],
      row => Number(row['records'])
    )!;
  }

  async countByType(workspaceId: string, within: readonly (readonly string[])[]) {
    const conditions = within.map(() => 'AND id IN (SELECT value FROM json_each(?))').join(' ');
    return this.all(
      `SELECT entity_type_id, SUM(parent_id IS NULL) AS products,
              SUM(parent_id IS NOT NULL) AS variants
       FROM entity WHERE workspace_id = ? AND status <> 'archived' ${conditions}
       GROUP BY entity_type_id ORDER BY entity_type_id`,
      [workspaceId, ...within.map(catalogs => catalogMembers(this.db, workspaceId, catalogs))],
      row => ({
        entity_type_id: row['entity_type_id'] as string,
        products: Number(row['products']),
        variants: Number(row['variants'])
      })
    );
  }

  async listCatalogValues(workspaceId: string, code: string) {
    return this.all(
      `SELECT DISTINCT v.entity_id, v.attribute_id, v.locale, v.source LIKE 'rule:%' AS by_rule
       FROM value_candidate v
       JOIN entity e ON e.workspace_id = v.workspace_id AND e.id = v.entity_id
       WHERE v.workspace_id = ? AND v.catalog = ? AND v.state = 'active'
         AND e.status <> 'archived' AND e.id IN (SELECT value FROM json_each(?))`,
      [workspaceId, code, catalogMembers(this.db, workspaceId, [code])],
      (row): CatalogValueDb => ({
        entity_id: row['entity_id'] as string,
        attribute_id: row['attribute_id'] as string,
        locale: row['locale'] as string,
        by_rule: Boolean(row['by_rule'])
      })
    );
  }

  async addToCatalog(workspaceId: string, entityId: string, code: string, createdAt: Date) {
    const result = this.run(
      `INSERT INTO catalog_entity (workspace_id, catalog_code, entity_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE
       SET included = TRUE, by_rule = FALSE WHERE NOT catalog_entity.included OR catalog_entity.by_rule`,
      [workspaceId, code, entityId, createdAt.toISOString()]
    );
    return result.changes === 1;
  }

  async removeFromCatalog(workspaceId: string, entityId: string, code: string) {
    return (
      this.run(
        `DELETE FROM catalog_entity
         WHERE workspace_id = ? AND entity_id = ? AND catalog_code = ?`,
        [workspaceId, entityId, code]
      ).changes > 0
    );
  }
}
