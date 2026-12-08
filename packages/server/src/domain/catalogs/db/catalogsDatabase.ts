export type CatalogDb = {
  workspace_id: string;
  code: string;
  label: string;
  created_at: Date;
};

export type CatalogsDatabase = {
  listCatalogs(workspaceId: string): Promise<CatalogDb[]>;
  getCatalog(workspaceId: string, code: string): Promise<CatalogDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createCatalog(catalog: CatalogDb): Promise<void>;
  /** False when the catalog does not exist. */
  updateCatalog(
    workspaceId: string,
    code: string,
    changes: Pick<CatalogDb, 'label'>
  ): Promise<boolean>;
  /** True when a channel or a category tree belongs to the catalog. */
  isCatalogInUse(workspaceId: string, code: string): Promise<boolean>;
  /** False when the catalog does not exist. Callers check `isCatalogInUse` first. */
  deleteCatalog(workspaceId: string, code: string): Promise<boolean>;
};
