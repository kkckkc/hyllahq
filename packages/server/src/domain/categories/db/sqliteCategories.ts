import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type { CategoriesDatabase, CategoryDb, CategoryTreeDb } from './categoriesDatabase';

const mapTree = (row: Record<string, unknown>): CategoryTreeDb => ({
  ...(row as CategoryTreeDb),
  created_at: new Date(row['created_at'] as string)
});

const mapCategory = (row: Record<string, unknown>): CategoryDb => ({
  ...(row as CategoryDb),
  created_at: new Date(row['created_at'] as string)
});

export class SqliteCategoriesDatabase extends SqliteDatabaseBase implements CategoriesDatabase {
  async listTrees(workspaceId: string) {
    return this.all(
      'SELECT * FROM category_tree WHERE workspace_id = ? ORDER BY kind, code',
      [workspaceId],
      mapTree
    );
  }

  async getTree(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM category_tree WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapTree
    );
  }

  async createTree(tree: CategoryTreeDb) {
    this.run(
      `INSERT INTO category_tree (workspace_id, code, label, kind, channel_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        tree.workspace_id,
        tree.code,
        tree.label,
        tree.kind,
        tree.channel_code,
        tree.created_at.toISOString()
      ]
    );
  }

  async updateTree(tree: CategoryTreeDb) {
    this.run(
      'UPDATE category_tree SET label = ?, channel_code = ? WHERE workspace_id = ? AND code = ?',
      [tree.label, tree.channel_code, tree.workspace_id, tree.code]
    );
  }

  async deleteTree(workspaceId: string, code: string) {
    return (
      this.run('DELETE FROM category_tree WHERE workspace_id = ? AND code = ?', [workspaceId, code])
        .changes > 0
    );
  }

  async listCategories(workspaceId: string, treeCode: string) {
    return this.all(
      `SELECT * FROM category WHERE workspace_id = ? AND tree_code = ?
       ORDER BY sort_order, label, id`,
      [workspaceId, treeCode],
      mapCategory
    );
  }

  async getCategory(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM category WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapCategory
    );
  }

  async createCategory(category: CategoryDb) {
    this.run(
      `INSERT INTO category
         (workspace_id, id, tree_code, parent_id, code, label, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        category.workspace_id,
        category.id,
        category.tree_code,
        category.parent_id,
        category.code,
        category.label,
        category.sort_order,
        category.created_at.toISOString()
      ]
    );
  }

  async updateCategory(category: CategoryDb) {
    this.run('UPDATE category SET label = ?, sort_order = ? WHERE workspace_id = ? AND id = ?', [
      category.label,
      category.sort_order,
      category.workspace_id,
      category.id
    ]);
  }

  async moveCategory(workspaceId: string, id: string, parentId: string | null) {
    this.run('UPDATE category SET parent_id = ? WHERE workspace_id = ? AND id = ?', [
      parentId,
      workspaceId,
      id
    ]);
  }

  async deleteCategory(workspaceId: string, id: string) {
    return (
      this.run('DELETE FROM category WHERE workspace_id = ? AND id = ?', [workspaceId, id])
        .changes > 0
    );
  }

  async listForEntity(workspaceId: string, entityId: string) {
    return this.all(
      `SELECT c.* FROM category c
       JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
       WHERE ec.workspace_id = ? AND ec.entity_id = ?
       ORDER BY c.tree_code, c.sort_order, c.label, c.id`,
      [workspaceId, entityId],
      mapCategory
    );
  }

  async listEntityIds(workspaceId: string, categoryId: string) {
    return this.all(
      `SELECT entity_id FROM entity_category WHERE workspace_id = ? AND category_id = ?
       ORDER BY entity_id`,
      [workspaceId, categoryId],
      row => row['entity_id'] as string
    );
  }

  async addToCategory(workspaceId: string, entityId: string, categoryId: string, createdAt: Date) {
    this.run(
      `INSERT INTO entity_category (workspace_id, entity_id, category_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, entity_id, category_id) DO NOTHING`,
      [workspaceId, entityId, categoryId, createdAt.toISOString()]
    );
  }

  async removeFromCategory(workspaceId: string, entityId: string, categoryId: string) {
    return (
      this.run(
        `DELETE FROM entity_category
         WHERE workspace_id = ? AND entity_id = ? AND category_id = ?`,
        [workspaceId, entityId, categoryId]
      ).changes > 0
    );
  }
}
