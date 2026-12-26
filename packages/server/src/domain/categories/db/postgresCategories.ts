import { readSmartCriteria } from '../../filters/storedFilters';
import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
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

type CategoryRow = Omit<CategoryDb, 'rule'> & { rule: Parameters<typeof readSmartCriteria>[0] };

const mapCategory = <R extends CategoryRow>(row: R) => ({
  ...row,
  rule: readSmartCriteria(row.rule)
});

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
      UPDATE category_tree SET label = ${tree.label}, catalog_code = ${tree.catalog_code},
        source_version = ${tree.source_version}, source_hash = ${tree.source_hash},
        retire_old_ids_on = ${tree.retire_old_ids_on}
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
    const rows = await this.sql<CategoryRow[]>`
      SELECT * FROM category
      WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
      ORDER BY sort_order, label, id
    `.catch(normalizePostgresError);
    return rows.map(mapCategory);
  }

  async getCategory(workspaceId: string, id: string) {
    const rows = await this.sql<CategoryRow[]>`
      SELECT * FROM category WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? mapCategory(rows[0]) : null;
  }

  async createCategory(category: CategoryDb) {
    await this.sql`INSERT INTO category ${this.sql(this.row(category))}`.catch(
      normalizePostgresError
    );
  }

  /** The category as a row, with the rule as JSON. */
  private row(category: CategoryDb) {
    return {
      ...category,
      rule: category.rule === null ? null : this.sql.json(category.rule as postgres.JSONValue)
    };
  }

  async updateCategory(category: CategoryDb) {
    const { rule } = this.row(category);
    await this.sql`
      UPDATE category SET label = ${category.label}, sort_order = ${category.sort_order},
        rule = ${rule}
      WHERE workspace_id = ${category.workspace_id} AND id = ${category.id}
    `.catch(normalizePostgresError);
  }

  async listSmartCategories(workspaceId: string) {
    const rows = await this.sql<CategoryRow[]>`
      SELECT * FROM category WHERE workspace_id = ${workspaceId} AND rule IS NOT NULL
      ORDER BY tree_code, id
    `.catch(normalizePostgresError);
    return rows.map(mapCategory);
  }

  async listSmartWorkspaceIds() {
    const rows = await this.sql<{ workspace_id: string }[]>`
      SELECT DISTINCT workspace_id FROM category WHERE rule IS NOT NULL
    `.catch(normalizePostgresError);
    return rows.map(row => row.workspace_id);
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
    const rows = await this.sql<CategoryRow[]>`
      SELECT c.* FROM category c
      JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
      WHERE ec.workspace_id = ${workspaceId} AND ec.entity_id = ${entityId}
      ORDER BY c.tree_code, c.sort_order, c.label, c.id
    `.catch(normalizePostgresError);
    return rows.map(mapCategory);
  }

  async listEntityIds(workspaceId: string, categoryId: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM entity_category
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
      ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async listForEntities(workspaceId: string, entityIds: readonly string[]) {
    const rows = await this.sql<(CategoryRow & { placed_id: string })[]>`
      SELECT ec.entity_id AS placed_id, c.* FROM category c
      JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
      WHERE ec.workspace_id = ${workspaceId} AND ec.entity_id = ANY(${[...entityIds]}::text[])
      ORDER BY ec.entity_id, c.tree_code, c.sort_order, c.label, c.id
    `.catch(normalizePostgresError);
    return rows.map(({ placed_id, ...category }) => ({
      entity_id: placed_id,
      category: mapCategory(category)
    }));
  }

  async pageEntityIds(
    workspaceId: string,
    categoryId: string,
    page: { in_catalogs?: readonly string[]; limit: number; offset: number }
  ) {
    const from = this.sql`
      FROM entity_category ec
      WHERE ec.workspace_id = ${workspaceId} AND ec.category_id = ${categoryId}
      ${
        page.in_catalogs === undefined
          ? this.sql``
          : this.sql`AND EXISTS (SELECT 1 FROM effective_catalog_entity ce
        WHERE ce.workspace_id = ec.workspace_id AND ce.entity_id = ec.entity_id
          AND ce.catalog_code = ANY(${[...page.in_catalogs]}::text[]))`
      }`;
    const counted = await this.sql<{ total: number }[]>`
      SELECT COUNT(*)::int AS total ${from}
    `.catch(normalizePostgresError);
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT ec.entity_id ${from} ORDER BY ec.created_at DESC, ec.entity_id
      LIMIT ${page.limit} OFFSET ${page.offset}
    `.catch(normalizePostgresError);
    return { ids: rows.map(row => row.entity_id), total: counted[0]?.total ?? 0 };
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

  async getOverride(workspaceId: string, categoryId: string, entityId: string) {
    const rows = await this.sql<CategoryOverrideDb[]>`
      SELECT * FROM category_override
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
        AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async setOverride(override: CategoryOverrideDb) {
    await this.sql`
      INSERT INTO category_override ${this.sql(override)}
      ON CONFLICT (workspace_id, category_id, entity_id) DO UPDATE SET
        kind = excluded.kind, created_at = excluded.created_at, created_by = excluded.created_by
    `.catch(normalizePostgresError);
  }

  async removeOverride(workspaceId: string, categoryId: string, entityId: string) {
    const rows = await this.sql`
      DELETE FROM category_override
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
        AND entity_id = ${entityId}
      RETURNING entity_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listOverrides(workspaceId: string, categoryId: string) {
    return await this.sql<CategoryOverrideDb[]>`
      SELECT * FROM category_override
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
      ORDER BY entity_id
    `.catch(normalizePostgresError);
  }

  async listOverridesForEntity(workspaceId: string, entityId: string) {
    return await this.sql<CategoryOverrideDb[]>`
      SELECT * FROM category_override
      WHERE workspace_id = ${workspaceId} AND entity_id = ${entityId}
      ORDER BY category_id
    `.catch(normalizePostgresError);
  }

  async listMembers(workspaceId: string, categoryId: string, filter: CategoryMemberFilter) {
    const { state, in_catalogs, limit, offset } = filter;
    const { sql } = this;
    const reach =
      in_catalogs === undefined
        ? sql``
        : sql`AND EXISTS (
            SELECT 1 FROM effective_catalog_entity ce
            WHERE ce.workspace_id = e.workspace_id AND ce.entity_id = e.id
              AND ce.catalog_code = ANY(${[...in_catalogs]}::text[])
          )`;
    const members =
      state === 'included'
        ? sql`entity_category m
            JOIN entity e ON e.workspace_id = m.workspace_id AND e.id = m.entity_id
            LEFT JOIN category_override o ON o.workspace_id = m.workspace_id
              AND o.category_id = m.category_id AND o.entity_id = m.entity_id`
        : sql`category_override m
            JOIN entity e ON e.workspace_id = m.workspace_id AND e.id = m.entity_id
            JOIN category_override o ON o.workspace_id = m.workspace_id
              AND o.category_id = m.category_id AND o.entity_id = m.entity_id
              AND o.kind = 'exclude'`;
    const where = sql`m.workspace_id = ${workspaceId} AND m.category_id = ${categoryId} ${reach}`;
    const items = await sql<CategoryMemberDb[]>`
      SELECT e.id AS entity_id, o.kind AS override,
        o.created_at AS overridden_at, o.created_by AS overridden_by
      FROM ${members} WHERE ${where}
      ORDER BY m.created_at DESC, e.id LIMIT ${limit} OFFSET ${offset}
    `.catch(normalizePostgresError);
    const counted = await sql<{ total: string }[]>`
      SELECT COUNT(*) AS total FROM ${members} WHERE ${where}
    `.catch(normalizePostgresError);
    return { items: [...items], total: Number(counted[0]?.total ?? 0) };
  }

  async countPlaced(workspaceId: string, entityTypeId: string) {
    const rows = await this.sql<{ count: number }[]>`
      SELECT COUNT(DISTINCT ec.entity_id)::int AS count FROM entity_category ec
      JOIN entity e ON e.workspace_id = ec.workspace_id AND e.id = ec.entity_id
      WHERE ec.workspace_id = ${workspaceId} AND e.entity_type_id = ${entityTypeId}
    `.catch(normalizePostgresError);
    return rows[0]!.count;
  }

  async countByCategory(
    workspaceId: string,
    treeCode: string,
    { in_catalogs }: { in_catalogs?: readonly string[] }
  ) {
    const membership = (entity: ReturnType<typeof this.sql>) =>
      in_catalogs === undefined
        ? this.sql``
        : this.sql`AND EXISTS (SELECT 1 FROM effective_catalog_entity m
            WHERE m.workspace_id = ${entity}.workspace_id AND m.entity_id = ${entity}.id
              AND m.catalog_code = ANY(${[...in_catalogs]}::text[]))`;
    // Each category with those above it, and each placement up to its root record, are worked out
    // apart, so that records are joined to the categories above only once
    const rows = await this.sql<CategoryCountRow[]>`
      WITH RECURSIVE
        above(id, category_id) AS (
          SELECT id, id FROM category WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
          UNION SELECT above.id, k.parent_id FROM above
            JOIN category k ON k.workspace_id = ${workspaceId} AND k.id = above.category_id
            WHERE k.parent_id IS NOT NULL),
        climb(id, parent_id, category_id) AS (
          SELECT en.id, en.parent_id, ec.category_id FROM category c
            JOIN entity_category ec ON ec.workspace_id = c.workspace_id AND ec.category_id = c.id
            JOIN entity en ON en.workspace_id = ec.workspace_id AND en.id = ec.entity_id
            WHERE c.workspace_id = ${workspaceId} AND c.tree_code = ${treeCode}
              ${membership(this.sql`en`)}
          UNION SELECT p.id, p.parent_id, climb.category_id FROM climb
            JOIN entity p ON p.id = climb.parent_id WHERE p.workspace_id = ${workspaceId}),
        placed(root_id, entity_type_id, category_id) AS MATERIALIZED (
          SELECT r.id, r.entity_type_id, climb.category_id FROM climb
            JOIN entity r ON r.workspace_id = ${workspaceId} AND r.id = climb.id
            JOIN entity_type t ON t.workspace_id = r.workspace_id AND t.id = r.entity_type_id
            WHERE climb.parent_id IS NULL AND t.can_be_categorized ${membership(this.sql`r`)})
      SELECT above.category_id, placed.entity_type_id, COUNT(DISTINCT placed.root_id)::int AS count
        FROM placed JOIN above ON above.id = placed.category_id
        GROUP BY above.category_id, placed.entity_type_id
      UNION ALL SELECT NULL, t.id,
        ((SELECT COUNT(*) FROM entity e WHERE e.workspace_id = t.workspace_id
            AND e.entity_type_id = t.id AND e.parent_id IS NULL ${membership(this.sql`e`)})
          - (SELECT COUNT(DISTINCT root_id) FROM placed WHERE placed.entity_type_id = t.id))::int
        FROM entity_type t WHERE t.workspace_id = ${workspaceId} AND t.can_be_categorized
    `.catch(normalizePostgresError);
    return toCategoryCounts(rows);
  }

  async listPlacements(workspaceId: string, treeCode: string) {
    return await this.sql<{ entity_id: string; category_id: string }[]>`
      SELECT ec.entity_id, ec.category_id FROM entity_category ec
      JOIN category c ON c.workspace_id = ec.workspace_id AND c.id = ec.category_id
      WHERE c.workspace_id = ${workspaceId} AND c.tree_code = ${treeCode}
      ORDER BY ec.entity_id, ec.category_id
    `.catch(normalizePostgresError);
  }

  async saveImportedCategories(categories: CategoryDb[]) {
    // Parameters of one statement are limited, so large taxonomies are written in batches
    for (let start = 0; start < categories.length; start += 1000) {
      await this.sql`
        INSERT INTO category ${this.sql(categories.slice(start, start + 1000).map(c => this.row(c)))}
        ON CONFLICT (workspace_id, id) DO UPDATE SET
          parent_id = excluded.parent_id, label = excluded.label,
          sort_order = excluded.sort_order, retired_at = excluded.retired_at
      `.catch(normalizePostgresError);
    }
  }

  async listChildren(workspaceId: string, treeCode: string, parentId: string | null) {
    const rows = await this.sql<(CategoryRow & { has_children: boolean })[]>`
      SELECT c.*, EXISTS (
        SELECT 1 FROM category k WHERE k.workspace_id = c.workspace_id AND k.parent_id = c.id
      ) AS has_children
      FROM category c
      WHERE c.workspace_id = ${workspaceId} AND c.tree_code = ${treeCode}
        AND c.parent_id IS NOT DISTINCT FROM ${parentId}
      ORDER BY c.sort_order, c.label, c.id
    `.catch(normalizePostgresError);
    return rows.map(mapCategory);
  }

  async searchCategories(workspaceId: string, treeCode: string, query: string, limit: number) {
    const pattern = `%${query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.sql<CategoryRow[]>`
      SELECT * FROM category
      WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode} AND retired_at IS NULL
        AND (lower(label) LIKE ${pattern} OR external_id = ${query})
      ORDER BY length(label), label, id LIMIT ${limit}
    `.catch(normalizePostgresError);
    return rows.map(mapCategory);
  }

  async deleteTreeCategories(workspaceId: string, treeCode: string) {
    await this.sql`
      UPDATE category SET parent_id = NULL
      WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
    `.catch(normalizePostgresError);
    await this.sql`
      DELETE FROM category WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
    `.catch(normalizePostgresError);
  }

  async listMappings(workspaceId: string) {
    return await this.sql<CategoryMappingDb[]>`
      SELECT * FROM category_mapping WHERE workspace_id = ${workspaceId}
      ORDER BY target_tree_code, category_id
    `.catch(normalizePostgresError);
  }

  async setMapping(mapping: CategoryMappingDb) {
    await this.sql`
      INSERT INTO category_mapping ${this.sql(mapping)}
      ON CONFLICT (workspace_id, category_id, target_tree_code) DO UPDATE SET
        target_category_id = excluded.target_category_id, updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
    `.catch(normalizePostgresError);
  }

  async removeMapping(workspaceId: string, categoryId: string, targetTreeCode: string) {
    const rows = await this.sql`
      DELETE FROM category_mapping
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
        AND target_tree_code = ${targetTreeCode}
      RETURNING category_id
    `.catch(normalizePostgresError);
    return rows.length > 0;
  }

  async listNavigationMappings(workspaceId: string) {
    return await this.sql<CategoryMappingDb[]>`
      SELECT * FROM category_navigation_mapping WHERE workspace_id = ${workspaceId}
      ORDER BY target_tree_code, category_id, target_category_id
    `.catch(normalizePostgresError);
  }

  async replaceNavigationMappings(
    workspaceId: string,
    categoryId: string,
    targetTreeCode: string,
    mappings: CategoryMappingDb[]
  ) {
    await this.sql`
      DELETE FROM category_navigation_mapping
      WHERE workspace_id = ${workspaceId} AND category_id = ${categoryId}
        AND target_tree_code = ${targetTreeCode}
    `.catch(normalizePostgresError);
    for (const mapping of mappings) {
      await this.sql`
        INSERT INTO category_navigation_mapping ${this.sql(mapping)} ON CONFLICT DO NOTHING
      `.catch(normalizePostgresError);
    }
  }

  async listUpdates(workspaceId: string, treeCode: string) {
    return await this.sql<TaxonomyUpdateDb[]>`
      SELECT * FROM taxonomy_update
      WHERE workspace_id = ${workspaceId} AND tree_code = ${treeCode}
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
  }

  async getUpdate(workspaceId: string, id: string) {
    const rows = await this.sql<TaxonomyUpdateDb[]>`
      SELECT * FROM taxonomy_update WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createUpdate(update: TaxonomyUpdateDb) {
    const row = {
      ...update,
      changes: this.sql.json(update.changes as unknown as postgres.JSONValue),
      change_list:
        update.change_list && this.sql.json(update.change_list as unknown as postgres.JSONValue),
      kept: this.sql.json(update.kept)
    };
    await this.sql`INSERT INTO taxonomy_update ${this.sql(row)}`.catch(normalizePostgresError);
  }

  async setUpdateChangeList(
    workspaceId: string,
    id: string,
    changeList: TaxonomyChangeListDb | null
  ) {
    const value = changeList && this.sql.json(changeList as unknown as postgres.JSONValue);
    await this.sql`
      UPDATE taxonomy_update SET change_list = ${value}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async setUpdateKept(workspaceId: string, id: string, kept: string[]) {
    await this.sql`
      UPDATE taxonomy_update SET kept = ${this.sql.json(kept)}
      WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }
}
