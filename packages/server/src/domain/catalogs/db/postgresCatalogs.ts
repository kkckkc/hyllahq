import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { CatalogDb, CatalogsDatabase } from './catalogsDatabase';

export class PostgresCatalogsDatabase extends PostgresDatabaseBase implements CatalogsDatabase {
  async listCatalogs(workspaceId: string) {
    return await this.sql<CatalogDb[]>`
      SELECT * FROM catalog WHERE workspace_id = ${workspaceId} ORDER BY code
    `.catch(normalizePostgresError);
  }

  async getCatalog(workspaceId: string, code: string) {
    const rows = await this.sql<CatalogDb[]>`
      SELECT * FROM catalog WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createCatalog(catalog: CatalogDb) {
    await this.sql`INSERT INTO catalog ${this.sql(catalog)}`.catch(normalizePostgresError);
  }

  async updateCatalog(workspaceId: string, code: string, changes: Pick<CatalogDb, 'label'>) {
    const result = await this.sql`
      UPDATE catalog SET label = ${changes.label}
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }

  async isCatalogInUse(workspaceId: string, code: string) {
    const rows = await this.sql`
      SELECT 1 AS used WHERE EXISTS (
        SELECT 1 FROM channel WHERE workspace_id = ${workspaceId} AND catalog_code = ${code})
      OR EXISTS (
        SELECT 1 FROM category_tree WHERE workspace_id = ${workspaceId} AND catalog_code = ${code})
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async deleteCatalog(workspaceId: string, code: string) {
    const result = await this.sql`
      DELETE FROM catalog WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return result.count === 1;
  }
}
