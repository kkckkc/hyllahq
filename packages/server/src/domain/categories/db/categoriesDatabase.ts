import type { SmartCriteria } from '@hyllahq/api-types/categoriesContract';
import type {
  ChangeListProblem,
  TaxonomyChange,
  TaxonomySource
} from '@hyllahq/api-types/taxonomiesContract';

export type CategoryTreeKind = 'master' | 'channel';

export type CategoryTreeDb = {
  workspace_id: string;
  code: string;
  label: string;
  kind: CategoryTreeKind;
  /** The catalog the tree belongs to; null for the whole workspace, and always for the master. */
  catalog_code: string | null;
  /** The channel whose taxonomy the tree was imported from; null for a tree edited here. */
  source: TaxonomySource | null;
  source_version: string | null;
  /** A hash of the imported file, to tell an unchanged one apart. */
  source_hash: string | null;
  /** When the channel stops accepting the ids a newer version dropped, as YYYY-MM-DD. */
  retire_old_ids_on: string | null;
  created_at: Date;
};

export type CategoryDb = {
  workspace_id: string;
  id: string;
  tree_code: string;
  parent_id: string | null;
  code: string;
  label: string;
  sort_order: number;
  /** The channel's own id; null in a tree edited here. */
  external_id: string | null;
  /** When a newer version of the taxonomy stopped holding the category. */
  retired_at: Date | null;
  /** The criteria of a smart category, whose entities follow them; null for a manual one. */
  rule: SmartCriteria | null;
  created_at: Date;
};

/** What someone decided for one record of a smart category, whatever its criteria say. */
export type CategoryOverrideDb = {
  workspace_id: string;
  category_id: string;
  entity_id: string;
  /** `pin` keeps a record in that does not match; `exclude` keeps one out that does. */
  kind: 'pin' | 'exclude';
  created_at: Date;
  created_by: string | null;
};

export type CategoryMemberDb = {
  entity_id: string;
  /** The override of the record, or null when it is there by the criteria. */
  override: CategoryOverrideDb['kind'] | null;
  overridden_at: Date | null;
  overridden_by: string | null;
};

export type CategoryMemberFilter = {
  /** The records in the category, or those excluded from it. */
  state: 'included' | 'excluded';
  /** Only records effectively in one of these catalogs. */
  in_catalogs?: readonly string[];
  limit: number;
  offset: number;
};

export type CategoryMappingDb = {
  workspace_id: string;
  category_id: string;
  target_tree_code: string;
  target_category_id: string;
  updated_at: Date;
  updated_by: string | null;
};

/** `exact` is set for what a change list states. */
export type TaxonomyChangeDb = Omit<TaxonomyChange, 'exact'> & { exact?: true };

export type TaxonomyChangeListDb = {
  file_name: string;
  uploaded_at: string;
  /** All changes of the update, with those the list states in place of the inferred ones. */
  changes: TaxonomyChangeDb[];
  problems: ChangeListProblem[];
};

export type TaxonomyUpdateDb = {
  workspace_id: string;
  id: string;
  tree_code: string;
  from_version: string;
  to_version: string;
  /** As inferred when the version was imported. */
  changes: TaxonomyChangeDb[];
  change_list: TaxonomyChangeListDb | null;
  /** The split categories the user chose to keep their mappings on. */
  kept: string[];
  created_at: Date;
};

export type CategoryCounts = {
  /** Categories without records are left out. */
  categories: { category_id: string; entity_type_id: string; count: number }[];
  /** One entry for each type that can be categorized. */
  uncategorized: { entity_type_id: string; count: number }[];
};

/** A count as it is queried; without a category it is of the uncategorized records. */
export type CategoryCountRow = {
  category_id: string | null;
  entity_type_id: string;
  count: number;
};

export const toCategoryCounts = (rows: readonly CategoryCountRow[]): CategoryCounts => ({
  categories: rows.flatMap(({ category_id, entity_type_id, count }) =>
    category_id === null ? [] : [{ category_id, entity_type_id, count }]
  ),
  uncategorized: rows.flatMap(({ category_id, entity_type_id, count }) =>
    category_id === null ? [{ entity_type_id, count }] : []
  )
});

/**
 * Errors are DatabaseErrors: `unique` for a taken code (or a second master tree), `foreign` for an
 * unknown reference, or for deleting something that is still referenced.
 */
export type CategoriesDatabase = {
  listTrees(workspaceId: string): Promise<CategoryTreeDb[]>;
  getTree(workspaceId: string, code: string): Promise<CategoryTreeDb | null>;
  createTree(tree: CategoryTreeDb): Promise<void>;
  updateTree(tree: CategoryTreeDb): Promise<void>;
  /** Whether the tree existed. */
  deleteTree(workspaceId: string, code: string): Promise<boolean>;

  listCategories(workspaceId: string, treeCode: string): Promise<CategoryDb[]>;
  getCategory(workspaceId: string, id: string): Promise<CategoryDb | null>;
  createCategory(category: CategoryDb): Promise<void>;
  /** Saves the label, the order and the rule. */
  updateCategory(category: CategoryDb): Promise<void>;
  /** The categories of the workspace that have a rule. */
  listSmartCategories(workspaceId: string): Promise<CategoryDb[]>;
  /** Every workspace that has a smart category. */
  listSmartWorkspaceIds(): Promise<string[]>;
  /** Throws `foreign` when the parent is not in the same tree. */
  moveCategory(workspaceId: string, id: string, parentId: string | null): Promise<void>;
  /** Whether the category existed. */
  deleteCategory(workspaceId: string, id: string): Promise<boolean>;

  listForEntity(workspaceId: string, entityId: string): Promise<CategoryDb[]>;
  /** The placements of each of these entities, each entity's in the order of `listForEntity`. */
  listForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<{ entity_id: string; category: CategoryDb }[]>;
  listEntityIds(workspaceId: string, categoryId: string): Promise<string[]>;
  /**
   * Pages through the entities placed in the category itself, the latest placed first. Only those
   * in one of `in_catalogs` when given; `total` ignores paging.
   */
  pageEntityIds(
    workspaceId: string,
    categoryId: string,
    page: { in_catalogs?: readonly string[]; limit: number; offset: number }
  ): Promise<{ ids: string[]; total: number }>;
  /** Placing an entity twice in the same category is a no-op. */
  addToCategory(
    workspaceId: string,
    entityId: string,
    categoryId: string,
    createdAt: Date
  ): Promise<void>;
  /** Whether the entity was in the category. */
  removeFromCategory(workspaceId: string, entityId: string, categoryId: string): Promise<boolean>;
  getOverride(
    workspaceId: string,
    categoryId: string,
    entityId: string
  ): Promise<CategoryOverrideDb | null>;
  /** Replaces the override the record has in the category, if any. */
  setOverride(override: CategoryOverrideDb): Promise<void>;
  /** Whether there was one. */
  removeOverride(workspaceId: string, categoryId: string, entityId: string): Promise<boolean>;
  listOverrides(workspaceId: string, categoryId: string): Promise<CategoryOverrideDb[]>;
  listOverridesForEntity(workspaceId: string, entityId: string): Promise<CategoryOverrideDb[]>;
  /** A page of the records in or excluded from a category, newest first; `total` ignores paging. */
  listMembers(
    workspaceId: string,
    categoryId: string,
    filter: CategoryMemberFilter
  ): Promise<{ items: CategoryMemberDb[]; total: number }>;
  /** How many records of the type, variants included, are placed in a category of any tree. */
  countPlaced(workspaceId: string, entityTypeId: string): Promise<number>;
  /**
   * How many root records of the types that can be categorized are in each category of the tree or
   * below it, and in none of them. A record counts once, with its variants. `in_catalogs` limits
   * both the records and the placements counted to those in one of these catalogs.
   */
  countByCategory(
    workspaceId: string,
    treeCode: string,
    filter: { in_catalogs?: readonly string[] }
  ): Promise<CategoryCounts>;
  /** Every placement in the categories of a tree. */
  listPlacements(
    workspaceId: string,
    treeCode: string
  ): Promise<{ entity_id: string; category_id: string }[]>;

  /**
   * Adds imported categories and updates the label, parent, order and retirement of those that
   * exist. A parent must come before its children.
   */
  saveImportedCategories(categories: CategoryDb[]): Promise<void>;
  /** The direct children, or the roots for null, each with whether it has children. */
  listChildren(
    workspaceId: string,
    treeCode: string,
    parentId: string | null
  ): Promise<(CategoryDb & { has_children: boolean })[]>;
  /** Categories that are not retired whose label contains the text or whose external id it is. */
  searchCategories(
    workspaceId: string,
    treeCode: string,
    query: string,
    limit: number
  ): Promise<CategoryDb[]>;
  /** Deletes every category of a tree. Throws `foreign` when a record is placed in one. */
  deleteTreeCategories(workspaceId: string, treeCode: string): Promise<void>;

  listMappings(workspaceId: string): Promise<CategoryMappingDb[]>;
  /** Sets the one category of the target tree that a category maps to. */
  setMapping(mapping: CategoryMappingDb): Promise<void>;
  /** Whether the mapping existed. */
  removeMapping(workspaceId: string, categoryId: string, targetTreeCode: string): Promise<boolean>;
  /** Every place of a category in a navigation tree; a category can have several in one tree. */
  listNavigationMappings(workspaceId: string): Promise<CategoryMappingDb[]>;
  /** Replaces the places of a category in a tree. Run in a transaction. */
  replaceNavigationMappings(
    workspaceId: string,
    categoryId: string,
    targetTreeCode: string,
    mappings: CategoryMappingDb[]
  ): Promise<void>;

  /** Oldest first. */
  listUpdates(workspaceId: string, treeCode: string): Promise<TaxonomyUpdateDb[]>;
  getUpdate(workspaceId: string, id: string): Promise<TaxonomyUpdateDb | null>;
  createUpdate(update: TaxonomyUpdateDb): Promise<void>;
  setUpdateKept(workspaceId: string, id: string, kept: string[]): Promise<void>;
  setUpdateChangeList(
    workspaceId: string,
    id: string,
    changeList: TaxonomyChangeListDb | null
  ): Promise<void>;
};
