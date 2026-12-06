import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { CategoriesDatabase, CategoryDb, CategoryTreeDb } from './categoriesDatabase';

export class PostgresCategoriesDatabase extends PostgresDatabaseBase implements CategoriesDatabase {
  async listTrees(workspaceId: string) {
    return await this.sql<CategoryTreeDb[]>`
      SELECT * FROM category_tree WHERE workspace_id = ${workspaceId} ORDER BY kind, code
    `.catch(normalizePostgresError);
  }

  async getTree(workspaceId: string, code: string) {
    const rows = await this.sql<CategoryTreeDb[]>`
      SELECT * FROM category_tree WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createTree(tree: CategoryTreeDb) {
    await this.sql`INSERT INTO category_tree ${this.sql(tree)}`.catch(normalizePostgresError);
  }

  async updateTree(tree: CategoryTreeDb) {
    await this.sql`
      UPDATE category_tree SET label = ${tree.label}, channel_code = ${tree.channel_code}
      WHERE workspace_id = ${tree.workspace_id} AND code = ${tree.code}
    `.catch(normalizePostgresError);
  }

  async deleteTree(workspaceId: string, code: string) {
    const rows = await this.sql`
      DELETE FROM category_tree WHERE workspace_id = ${workspaceId} AND code = ${code}
      RETURNING code
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listCategories(workspaceId: string, treeCode: string) {
    return await this.sql<CategoryDb[]>`
      SELECT * FROM category
      WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
      ORDER BY sort_order, label, id
    `.catch(normalizePostgresError);
  }

  async getCategory(workspaceId: string, id: string) {
    const rows = await this.sql<CategoryDb[]>`
      SELECT * FROM category WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createCategory(category: CategoryDb) {
    await this.sql`INSERT INTO category ${this.sql(category)}`.catch(normalizePostgresError);
  }

  async updateCategory(category: CategoryDb) {
    await this.sql`
      UPDATE category SET label = ${category.label}, sort_order = ${category.sort_order}
      WHERE workspace_id = ${category.workspace_id} AND id = ${category.id}
    `.catch(normalizePostgresError);
  }

  async moveCategory(workspaceId: string, id: string, parentId: string | null) {
    await this.sql`
      UPDATE category SET parent_id = ${parentId}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async deleteCategory(workspaceId: string, id: string) {
    const rows = await this.sql`
      DELETE FROM category WHERE workspace_id = ${workspaceId} AND id = ${id} RETURNING id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return await this.sql<CategoryDb[]>`
      SELECT c.* FROM category c
      JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
      WHERE ec.workspace_id = ${workspaceId} AND ec.entity_id = ${entityId}
      ORDER BY c.tree_code, c.sort_order, c.label, c.id
    `.catch(normalizePostgresError);
  }

  async listEntityIds(workspaceId: string, categoryId: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM entity_category
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
      ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async addToCategory(workspaceId: string, entityId: string, categoryId: string, createdAt: Date) {
    await this.sql`
      INSERT INTO entity_category (workspace_id, entity_id, category_id, created_at)
      VALUES (${workspaceId}, ${entityId}, ${categoryId}, ${createdAt})
      ON CONFLICT (workspace_id, entity_id, category_id) DO NOTHING
    `.catch(normalizePostgresError);
  }

  async removeFromCategory(workspaceId: string, entityId: string, categoryId: string) {
    const rows = await this.sql`
      DELETE FROM entity_category
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
        AND category_id = ${categoryId}
      RETURNING category_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }
}
