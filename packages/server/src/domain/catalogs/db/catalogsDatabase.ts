export type CatalogDb = {
  workspace_id: string;
  code: string;
  label: string;
  created_at: Date;
};

export type CatalogsDatabase = {
  listCatalogs(workspaceId: string): Promise<CatalogDb[]>;
  getCatalog(workspaceId: string, code: string): Promise<CatalogDb | null>;
  /** Locks the catalog against deletion for the rest of the assignment transaction. */
  getCatalogForAssignment(workspaceId: string, code: string): Promise<CatalogDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createCatalog(catalog: CatalogDb): Promise<void>;
  /** False when the catalog does not exist. */
  updateCatalog(
    workspaceId: string,
    code: string,
    changes: Pick<CatalogDb, 'label'>
  ): Promise<boolean>;
  /**
   * True when a channel, a category tree, an entity, a value or a member's access belongs to the
   * catalog.
   */
  isCatalogInUse(workspaceId: string, code: string): Promise<boolean>;
  /** False when the catalog does not exist. Throws a `foreign` DatabaseError when it is in use. */
  deleteCatalog(workspaceId: string, code: string): Promise<boolean>;
  /** Locks this record's assortment until the transaction ends. Acquire before reading memberships or opening a change set. */
  lockAssortment(workspaceId: string, entityId: string): Promise<void>;
  /** Effective memberships, including inheritance and rollup. */
  listEffectiveForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<{ entity_id: string; catalog_code: string }[]>;
  listOverrides(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<{ entity_id: string; catalog_code: string; included: boolean }[]>;
  setOverride(
    workspaceId: string,
    entityId: string,
    code: string,
    included: boolean | null
  ): Promise<boolean>;
  /** The catalogs the entity is directly included in, by code. */
  listForEntity(workspaceId: string, entityId: string): Promise<CatalogDb[]>;
  /** The catalog codes each of these entities is in, ordered by entity and code. */
  listForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<{ entity_id: string; catalog_code: string }[]>;
  /** The ids of all entities effectively in the catalog. */
  listEntityIds(workspaceId: string, code: string): Promise<string[]>;
  /**
   * How many records are not archived and are in every one of these sets of catalogs, where a record
   * is in a set when it is effectively in one of its catalogs. Without sets, the whole workspace.
   */
  countRecords(workspaceId: string, within: readonly (readonly string[])[]): Promise<number>;
  /** False when already a member. Throws a `foreign` DatabaseError for an unknown entity or catalog. */
  addToCatalog(
    workspaceId: string,
    entityId: string,
    code: string,
    createdAt: Date
  ): Promise<boolean>;
  /** False when the entity was not in the catalog. */
  removeFromCatalog(workspaceId: string, entityId: string, code: string): Promise<boolean>;
};
