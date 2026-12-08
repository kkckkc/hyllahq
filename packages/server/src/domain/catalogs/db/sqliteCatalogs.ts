import { SqliteDatabaseBase } from '../../../db/sqliteBase';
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
         SELECT 1 FROM category_tree WHERE workspace_id = ? AND catalog_code = ?)`,
      [workspaceId, code, workspaceId, code]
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
}
