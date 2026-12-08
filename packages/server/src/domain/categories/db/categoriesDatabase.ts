export type CategoryTreeKind = 'master' | 'channel';

export type CategoryTreeDb = {
  workspace_id: string;
  code: string;
  label: string;
  kind: CategoryTreeKind;
  /** The catalog the tree belongs to; null for the whole workspace, and always for the master. */
  catalog_code: string | null;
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
  created_at: Date;
};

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
  updateCategory(category: CategoryDb): Promise<void>;
  /** Throws `foreign` when the parent is not in the same tree. */
  moveCategory(workspaceId: string, id: string, parentId: string | null): Promise<void>;
  /** Whether the category existed. */
  deleteCategory(workspaceId: string, id: string): Promise<boolean>;

  listForEntity(workspaceId: string, entityId: string): Promise<CategoryDb[]>;
  listEntityIds(workspaceId: string, categoryId: string): Promise<string[]>;
  /** Placing an entity twice in the same category is a no-op. */
  addToCategory(
    workspaceId: string,
    entityId: string,
    categoryId: string,
    createdAt: Date
  ): Promise<void>;
  /** Whether the entity was in the category. */
  removeFromCategory(workspaceId: string, entityId: string, categoryId: string): Promise<boolean>;
};
