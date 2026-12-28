import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import { catalogMembers, inCatalogsSql } from './sqliteCatalogMembership';
import type { CatalogDb, CatalogsDatabase } from './catalogsDatabase';

const mapCatalog = (row: Record<string, unknown>): CatalogDb => ({
  ...(row as CatalogDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteCatalogsDatabase extends SqliteDatabaseBase implements CatalogsDatabase {
  async listCatalogs(workspaceId: string) {
    return this.all(
      'SELECT * FROM catalog WHERE workspace_id = ? ORDER BY code',
      [workspaceId],
      mapCatalog
    );
  }

  async getCatalog(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM catalog WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapCatalog
    );
  }

  async getCatalogForAssignment(workspaceId: string, code: string) {
    // The assignment transaction already holds the write lock.
    return this.getCatalog(workspaceId, code);
  }

  async createCatalog(catalog: CatalogDb) {
    this.run('INSERT INTO catalog (workspace_id, code, label, created_at) VALUES (?, ?, ?, ?)', [
      catalog.workspace_id,
      catalog.code,
      catalog.label,
      catalog.created_at.toISOString()
    ]);
  }

  async updateCatalog(workspaceId: string, code: string, changes: Pick<CatalogDb, 'label'>) {
    const result = this.run('UPDATE catalog SET label = ? WHERE workspace_id = ? AND code = ?', [
      changes.label,
      workspaceId,
      code
    ]);
    return result.changes === 1;
  }

  async isCatalogInUse(workspaceId: string, code: string) {
    const row = this.get<Record<string, unknown>>(
      `SELECT 1 AS used WHERE EXISTS (
         SELECT 1 FROM channel WHERE workspace_id = ? AND catalog_code = ?)
       OR EXISTS (
         SELECT 1 FROM category_tree WHERE workspace_id = ? AND catalog_code = ?)
       OR EXISTS (
         SELECT 1 FROM catalog_entity WHERE workspace_id = ? AND catalog_code = ?)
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
      `SELECT entity_id, catalog_code, included FROM catalog_entity
       WHERE workspace_id = ? AND entity_id IN (SELECT value FROM json_each(?))
       ORDER BY entity_id, catalog_code`,
      [workspaceId, JSON.stringify(entityIds)],
      row => ({
        entity_id: row['entity_id'] as string,
        catalog_code: row['catalog_code'] as string,
        included: Boolean(row['included'])
      })
    );
  }

  async setOverride(workspaceId: string, entityId: string, code: string, included: boolean | null) {
    if (included === null) return this.removeFromCatalog(workspaceId, entityId, code);
    const result = this.run(
      `INSERT INTO catalog_entity (workspace_id, entity_id, catalog_code, created_at, included)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE SET included = excluded.included
       WHERE catalog_entity.included <> excluded.included`,
      [workspaceId, entityId, code, new Date().toISOString(), Number(included)]
    );
    return result.changes > 0;
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return this.all(
      `SELECT c.* FROM catalog c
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

  async addToCatalog(workspaceId: string, entityId: string, code: string, createdAt: Date) {
    const result = this.run(
      `INSERT INTO catalog_entity (workspace_id, catalog_code, entity_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, catalog_code) DO UPDATE SET included = TRUE WHERE NOT catalog_entity.included`,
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
