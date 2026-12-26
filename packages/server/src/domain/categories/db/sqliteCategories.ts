import { normalizeSqliteError, SqliteDatabaseBase } from '../../../db/sqliteBase';
import { readSmartCriteria } from '../../filters/storedFilters';
import type {
  CategoriesDatabase,
  CategoryDb,
  CategoryMappingDb,
  CategoryMemberDb,
  CategoryMemberFilter,
  CategoryOverrideDb,
  CategoryTreeDb,
  TaxonomyChangeListDb,
  TaxonomyUpdateDb
} from './categoriesDatabase';
import { type CategoryCountRow, toCategoryCounts } from './categoriesDatabase';

const mapTree = (row: Record<string, unknown>): CategoryTreeDb => ({
  ...(row as CategoryTreeDb),
  created_at: new Date(row['created_at'] as string)
});

const mapCategory = (row: Record<string, unknown>): CategoryDb => ({
  ...(row as CategoryDb),
  retired_at: row['retired_at'] === null ? null : new Date(row['retired_at'] as string),
  rule: readSmartCriteria(JSON.parse((row['rule'] as string | null) ?? 'null')),
  created_at: new Date(row['created_at'] as string)
});

const mapMapping = (row: Record<string, unknown>): CategoryMappingDb => ({
  ...(row as CategoryMappingDb),
  updated_at: new Date(row['updated_at'] as string)
});

const mapOverride = (row: Record<string, unknown>): CategoryOverrideDb => ({
  ...(row as CategoryOverrideDb),
  created_at: new Date(row['created_at'] as string)
});

const mapMember = (row: Record<string, unknown>): CategoryMemberDb => ({
  ...(row as CategoryMemberDb),
  overridden_at: row['overridden_at'] === null ? null : new Date(row['overridden_at'] as string)
});

const mapUpdate = (row: Record<string, unknown>): TaxonomyUpdateDb => ({
  ...(row as TaxonomyUpdateDb),
  changes: JSON.parse(row['changes'] as string) as TaxonomyUpdateDb['changes'],
  change_list:
    row['change_list'] === null
      ? null
      : (JSON.parse(row['change_list'] as string) as TaxonomyChangeListDb),
  kept: JSON.parse(row['kept'] as string) as string[],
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
      `INSERT INTO category_tree
         (workspace_id, code, label, kind, catalog_code, source, source_version, source_hash,
          retire_old_ids_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tree.workspace_id,
        tree.code,
        tree.label,
        tree.kind,
        tree.catalog_code,
        tree.source,
        tree.source_version,
        tree.source_hash,
        tree.retire_old_ids_on,
        tree.created_at.toISOString()
      ]
    );
  }

  async updateTree(tree: CategoryTreeDb) {
    this.run(
      `UPDATE category_tree SET label = ?, catalog_code = ?, source_version = ?, source_hash = ?,
         retire_old_ids_on = ?
       WHERE workspace_id = ? AND code = ?`,
      [
        tree.label,
        tree.catalog_code,
        tree.source_version,
        tree.source_hash,
        tree.retire_old_ids_on,
        tree.workspace_id,
        tree.code
      ]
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
         (workspace_id, id, tree_code, parent_id, code, label, sort_order, external_id, retired_at,
          rule, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      this.categoryValues(category)
    );
  }

  private categoryValues(category: CategoryDb) {
    return [
      category.workspace_id,
      category.id,
      category.tree_code,
      category.parent_id,
      category.code,
      category.label,
      category.sort_order,
      category.external_id,
      category.retired_at?.toISOString() ?? null,
      category.rule === null ? null : JSON.stringify(category.rule),
      category.created_at.toISOString()
    ];
  }

  async updateCategory(category: CategoryDb) {
    this.run(
      'UPDATE category SET label = ?, sort_order = ?, rule = ? WHERE workspace_id = ? AND id = ?',
      [
        category.label,
        category.sort_order,
        category.rule === null ? null : JSON.stringify(category.rule),
        category.workspace_id,
        category.id
      ]
    );
  }

  async listSmartCategories(workspaceId: string) {
    return this.all(
      'SELECT * FROM category WHERE workspace_id = ? AND rule IS NOT NULL ORDER BY tree_code, id',
      [workspaceId],
      mapCategory
    );
  }

  async listSmartWorkspaceIds() {
    return this.all(
      'SELECT DISTINCT workspace_id FROM category WHERE rule IS NOT NULL',
      [],
      row => row['workspace_id'] as string
    );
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

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    return this.all(
      `SELECT ec.entity_id AS placed_id, c.* FROM category c
       JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
       WHERE ec.workspace_id = ? AND ec.entity_id IN (SELECT value FROM json_each(?))
       ORDER BY ec.entity_id, c.tree_code, c.sort_order, c.label, c.id`,
      [workspaceId, JSON.stringify(entityIds)],
      ({ placed_id, ...row }) => ({ entity_id: placed_id as string, category: mapCategory(row) })
    );
  }

  async pageEntityIds(
    workspaceId: string,
    categoryId: string,
    page: { in_catalogs?: readonly string[]; limit: number; offset: number }
  ) {
    const params: unknown[] = [workspaceId, categoryId];
    let reach = '';
    if (page.in_catalogs !== undefined) {
      reach = `AND EXISTS (SELECT 1 FROM effective_catalog_entity ce
        WHERE ce.workspace_id = ec.workspace_id AND ce.entity_id = ec.entity_id
          AND ce.catalog_code IN (SELECT value FROM json_each(?)))`;
      params.push(JSON.stringify(page.in_catalogs));
    }
    const from = `FROM entity_category ec WHERE ec.workspace_id = ? AND ec.category_id = ? ${reach}`;
    const total = this.get(`SELECT COUNT(*) AS total ${from}`, params, row => Number(row['total']));
    const ids = this.all(
      `SELECT ec.entity_id ${from} ORDER BY ec.created_at DESC, ec.entity_id LIMIT ? OFFSET ?`,
      [...params, page.limit, page.offset],
      row => row['entity_id'] as string
    );
    return { ids, total: total ?? 0 };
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

  async getOverride(workspaceId: string, categoryId: string, entityId: string) {
    return this.get(
      `SELECT * FROM category_override
       WHERE workspace_id = ? AND category_id = ? AND entity_id = ?`,
      [workspaceId, categoryId, entityId],
      mapOverride
    );
  }

  async setOverride(override: CategoryOverrideDb) {
    this.run(
      `INSERT INTO category_override
         (workspace_id, category_id, entity_id, kind, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, category_id, entity_id) DO UPDATE SET
         kind = excluded.kind, created_at = excluded.created_at,
         created_by = excluded.created_by`,
      [
        override.workspace_id,
        override.category_id,
        override.entity_id,
        override.kind,
        override.created_at.toISOString(),
        override.created_by
      ]
    );
  }

  async removeOverride(workspaceId: string, categoryId: string, entityId: string) {
    return (
      this.run(
        `DELETE FROM category_override
         WHERE workspace_id = ? AND category_id = ? AND entity_id = ?`,
        [workspaceId, categoryId, entityId]
      ).changes > 0
    );
  }

  async listOverrides(workspaceId: string, categoryId: string) {
    return this.all(
      `SELECT * FROM category_override WHERE workspace_id = ? AND category_id = ?
       ORDER BY entity_id`,
      [workspaceId, categoryId],
      mapOverride
    );
  }

  async listOverridesForEntity(workspaceId: string, entityId: string) {
    return this.all(
      `SELECT * FROM category_override WHERE workspace_id = ? AND entity_id = ?
       ORDER BY category_id`,
      [workspaceId, entityId],
      mapOverride
    );
  }

  async listMembers(workspaceId: string, categoryId: string, filter: CategoryMemberFilter) {
    const { state, in_catalogs, limit, offset } = filter;
    const reach =
      in_catalogs === undefined
        ? ''
        : `AND EXISTS (SELECT 1 FROM effective_catalog_entity ce
             WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id
               AND ce.catalog_code IN (SELECT value FROM json_each(?)))`;
    const from =
      state === 'included'
        ? `FROM entity_category m
           JOIN entity e ON e.workspace_id = m.workspace_id AND e.id = m.entity_id
           LEFT JOIN category_override o ON o.workspace_id = m.workspace_id
             AND o.category_id = m.category_id AND o.entity_id = m.entity_id`
        : `FROM category_override m
           JOIN entity e ON e.workspace_id = m.workspace_id AND e.id = m.entity_id
           JOIN category_override o ON o.workspace_id = m.workspace_id
             AND o.category_id = m.category_id AND o.entity_id = m.entity_id
             AND o.kind = 'exclude'`;
    const where = `WHERE m.workspace_id = ? AND m.category_id = ? ${reach}`;
    const params = [
      workspaceId,
      categoryId,
      ...(in_catalogs === undefined ? [] : [JSON.stringify(in_catalogs)])
    ];
    const items = this.all(
      `SELECT e.id AS entity_id, o.kind AS override,
         o.created_at AS overridden_at, o.created_by AS overridden_by
       ${from} ${where} ORDER BY m.created_at DESC, e.id LIMIT ? OFFSET ?`,
      [...params, limit, offset],
      mapMember
    );
    const total = this.get(`SELECT COUNT(*) AS total ${from} ${where}`, params, row =>
      Number(row['total'])
    );
    return { items, total: total ?? 0 };
  }

  async countPlaced(workspaceId: string, entityTypeId: string) {
    return this.get<{ count: number }>(
      `SELECT COUNT(DISTINCT ec.entity_id) AS count FROM entity_category ec
       JOIN entity e ON e.workspace_id = ec.workspace_id AND e.id = ec.entity_id
       WHERE ec.workspace_id = ? AND e.entity_type_id = ?`,
      [workspaceId, entityTypeId]
    )!.count;
  }

  async countByCategory(
    workspaceId: string,
    treeCode: string,
    { in_catalogs }: { in_catalogs?: readonly string[] }
  ) {
    const membership = (entity: string) =>
      in_catalogs === undefined
        ? ''
        : `AND EXISTS (SELECT 1 FROM effective_catalog_entity m
             WHERE m.workspace_id = ${entity}.workspace_id AND m.entity_id = ${entity}.id
               AND m.catalog_code IN (SELECT value FROM json_each(?)))`;
    const catalogs = in_catalogs === undefined ? [] : [JSON.stringify(in_catalogs)];
    // Each category with those above it, and each placement up to its root record, are worked out
    // apart, so that records are joined to the categories above only once
    const rows = this.all(
      `WITH RECURSIVE
         above(id, category_id) AS (
           SELECT id, id FROM category WHERE workspace_id = ? AND tree_code = ?
           UNION SELECT above.id, k.parent_id FROM above
             JOIN category k ON k.workspace_id = ? AND k.id = above.category_id
             WHERE k.parent_id IS NOT NULL),
         climb(id, parent_id, category_id) AS (
           SELECT en.id, en.parent_id, ec.category_id FROM category c
             JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
             JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
             WHERE c.workspace_id = ? AND c.tree_code = ? ${membership('en')}
           UNION SELECT p.id, p.parent_id, climb.category_id FROM climb
             JOIN entity p ON p.id = climb.parent_id WHERE p.workspace_id = ?),
         placed(root_id, entity_type_id, category_id) AS MATERIALIZED (
           SELECT r.id, r.entity_type_id, climb.category_id FROM climb
             JOIN entity r ON r.workspace_id = ? AND r.id = climb.id
             JOIN entity_type t ON t.workspace_id = r.workspace_id AND t.id = r.entity_type_id
             WHERE climb.parent_id IS NULL AND t.can_be_categorized = 1 ${membership('r')})
       SELECT above.category_id, placed.entity_type_id, COUNT(DISTINCT placed.root_id) AS count
         FROM placed JOIN above ON above.id = placed.category_id
         GROUP BY above.category_id, placed.entity_type_id
       UNION ALL SELECT NULL, t.id,
         (SELECT COUNT(*) FROM entity e WHERE e.workspace_id = t.workspace_id
            AND e.entity_type_id = t.id AND e.parent_id IS NULL ${membership('e')})
         - (SELECT COUNT(DISTINCT root_id) FROM placed WHERE placed.entity_type_id = t.id)
         FROM entity_type t WHERE t.workspace_id = ? AND t.can_be_categorized = 1`,
      [
        workspaceId,
        treeCode,
        workspaceId,
        workspaceId,
        treeCode,
        ...catalogs,
        workspaceId,
        workspaceId,
        ...catalogs,
        ...catalogs,
        workspaceId
      ],
      row => row as CategoryCountRow
    );
    return toCategoryCounts(rows);
  }

  async listPlacements(workspaceId: string, treeCode: string) {
    return this.all(
      `SELECT ec.entity_id, ec.category_id FROM entity_category ec
       JOIN category c ON c.workspace_id = ec.workspace_id AND c.id = ec.category_id
       WHERE c.workspace_id = ? AND c.tree_code = ?
       ORDER BY ec.entity_id, ec.category_id`,
      [workspaceId, treeCode],
      row => row as { entity_id: string; category_id: string }
    );
  }

  async saveImportedCategories(categories: CategoryDb[]) {
    try {
      const statement = this.db.prepare(
        `INSERT INTO category
           (workspace_id, id, tree_code, parent_id, code, label, sort_order, external_id,
            retired_at, rule, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (workspace_id, id) DO UPDATE SET
           parent_id = excluded.parent_id, label = excluded.label,
           sort_order = excluded.sort_order, retired_at = excluded.retired_at`
      );
      for (const category of categories) statement.run(...this.categoryValues(category));
    } catch (error) {
      normalizeSqliteError(error);
    }
  }

  async listChildren(workspaceId: string, treeCode: string, parentId: string | null) {
    return this.all(
      `SELECT c.*, EXISTS (
         SELECT 1 FROM category k WHERE k.workspace_id = c.workspace_id AND k.parent_id = c.id
       ) AS has_children
       FROM category c
       WHERE c.workspace_id = ? AND c.tree_code = ? AND c.parent_id IS ?
       ORDER BY c.sort_order, c.label, c.id`,
      [workspaceId, treeCode, parentId],
      row => ({ ...mapCategory(row), has_children: row['has_children'] === 1 })
    );
  }

  async searchCategories(workspaceId: string, treeCode: string, query: string, limit: number) {
    const text = query.toLowerCase();
    // Matched here, as SQLite only knows the case of ASCII letters
    return this.all(
      `SELECT * FROM category
       WHERE workspace_id = ? AND tree_code = ? AND retired_at IS NULL
       ORDER BY length(label), label, id`,
      [workspaceId, treeCode],
      mapCategory
    )
      .filter(
        ({ label, external_id }) => label.toLowerCase().includes(text) || external_id === query
      )
      .slice(0, limit);
  }

  async deleteTreeCategories(workspaceId: string, treeCode: string) {
    this.run('UPDATE category SET parent_id = NULL WHERE workspace_id = ? AND tree_code = ?', [
      workspaceId,
      treeCode
    ]);
    this.run('DELETE FROM category WHERE workspace_id = ? AND tree_code = ?', [
      workspaceId,
      treeCode
    ]);
  }

  async listMappings(workspaceId: string) {
    return this.all(
      `SELECT * FROM category_mapping WHERE workspace_id = ?
       ORDER BY target_tree_code, category_id`,
      [workspaceId],
      mapMapping
    );
  }

  async setMapping(mapping: CategoryMappingDb) {
    this.run(
      `INSERT INTO category_mapping
         (workspace_id, category_id, target_tree_code, target_category_id, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, category_id, target_tree_code) DO UPDATE SET
         target_category_id = excluded.target_category_id, updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
      [
        mapping.workspace_id,
        mapping.category_id,
        mapping.target_tree_code,
        mapping.target_category_id,
        mapping.updated_at.toISOString(),
        mapping.updated_by
      ]
    );
  }

  async removeMapping(workspaceId: string, categoryId: string, targetTreeCode: string) {
    return (
      this.run(
        `DELETE FROM category_mapping
         WHERE workspace_id = ? AND category_id = ? AND target_tree_code = ?`,
        [workspaceId, categoryId, targetTreeCode]
      ).changes > 0
    );
  }

  async listNavigationMappings(workspaceId: string) {
    return this.all(
      `SELECT * FROM category_navigation_mapping WHERE workspace_id = ?
       ORDER BY target_tree_code, category_id, target_category_id`,
      [workspaceId],
      mapMapping
    );
  }

  async replaceNavigationMappings(
    workspaceId: string,
    categoryId: string,
    targetTreeCode: string,
    mappings: CategoryMappingDb[]
  ) {
    this.run(
      `DELETE FROM category_navigation_mapping
       WHERE workspace_id = ? AND category_id = ? AND target_tree_code = ?`,
      [workspaceId, categoryId, targetTreeCode]
    );
    for (const mapping of mappings) {
      this.run(
        `INSERT INTO category_navigation_mapping
           (workspace_id, category_id, target_tree_code, target_category_id, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          mapping.workspace_id,
          mapping.category_id,
          mapping.target_tree_code,
          mapping.target_category_id,
          mapping.updated_at.toISOString(),
          mapping.updated_by
        ]
      );
    }
  }

  async listUpdates(workspaceId: string, treeCode: string) {
    return this.all(
      `SELECT * FROM taxonomy_update WHERE workspace_id = ? AND tree_code = ?
       ORDER BY created_at, id`,
      [workspaceId, treeCode],
      mapUpdate
    );
  }

  async getUpdate(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM taxonomy_update WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapUpdate
    );
  }

  async createUpdate(update: TaxonomyUpdateDb) {
    this.run(
      `INSERT INTO taxonomy_update
         (workspace_id, id, tree_code, from_version, to_version, changes, change_list, kept,
          created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        update.workspace_id,
        update.id,
        update.tree_code,
        update.from_version,
        update.to_version,
        JSON.stringify(update.changes),
        update.change_list && JSON.stringify(update.change_list),
        JSON.stringify(update.kept),
        update.created_at.toISOString()
      ]
    );
  }

  async setUpdateChangeList(
    workspaceId: string,
    id: string,
    changeList: TaxonomyChangeListDb | null
  ) {
    this.run('UPDATE taxonomy_update SET change_list = ? WHERE workspace_id = ? AND id = ?', [
      changeList && JSON.stringify(changeList),
      workspaceId,
      id
    ]);
  }

  async setUpdateKept(workspaceId: string, id: string, kept: string[]) {
    this.run('UPDATE taxonomy_update SET kept = ? WHERE workspace_id = ? AND id = ?', [
      JSON.stringify(kept),
      workspaceId,
      id
    ]);
  }
}
