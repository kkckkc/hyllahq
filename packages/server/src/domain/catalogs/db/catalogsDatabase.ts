import type { CatalogCriterion } from '@hyllahq/api-types/catalogsContract';

export type CatalogDb = {
  workspace_id: string;
  code: string;
  label: string;
  /** The conditions that fill it, one entry per record type; null when all is added by hand. */
  criteria: CatalogCriterion[] | null;
  created_at: Date;
};

/** Without conditions it is filled by hand. */
export type NewCatalogDb = Omit<CatalogDb, 'criteria'> & Partial<Pick<CatalogDb, 'criteria'>>;

/** What is set on one record for one catalog. */
export type OverrideDb = {
  entity_id: string;
  catalog_code: string;
  included: boolean;
  /** Set by the conditions of the catalog, not by hand. */
  by_rule: boolean;
};

/** A setting in a catalog, with what tells which conditions are about the record. */
export type CatalogSettingDb = Omit<OverrideDb, 'catalog_code'> & {
  entity_type_id: string;
  /** Whether the record is a variant, which conditions never match by itself. */
  variant: boolean;
};

/** How many records of a type there are, variants apart. */
export type CatalogTypeCountDb = { entity_type_id: string; products: number; variants: number };

/** That a record holds a value for one catalog, in a locale ('' for none). */
export type CatalogValueDb = { entity_id: string; attribute_id: string; locale: string };

export type CatalogsDatabase = {
  listCatalogs(workspaceId: string): Promise<CatalogDb[]>;
  getCatalog(workspaceId: string, code: string): Promise<CatalogDb | null>;
  /** Locks the catalog against deletion for the rest of the assignment transaction. */
  getCatalogForAssignment(workspaceId: string, code: string): Promise<CatalogDb | null>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createCatalog(catalog: NewCatalogDb): Promise<void>;
  /** False when the catalog does not exist. */
  updateCatalog(
    workspaceId: string,
    code: string,
    changes: Pick<CatalogDb, 'label' | 'criteria'>
  ): Promise<boolean>;
  /**
   * True when a channel, a category tree, an entity, a value or a member's access belongs to the
   * catalog. Records its conditions placed or that are kept out of them do not count.
   */
  isCatalogInUse(workspaceId: string, code: string): Promise<boolean>;
  /**
   * Takes what the conditions placed, and the exclusions from them, along. False when the catalog
   * does not exist. Call in a transaction. Throws a `foreign` DatabaseError when it is in use.
   */
  deleteCatalog(workspaceId: string, code: string): Promise<boolean>;
  /** Locks this record's assortment until the transaction ends. Acquire before reading memberships or opening a change set. */
  lockAssortment(workspaceId: string, entityId: string): Promise<void>;
  /** Effective memberships, including inheritance and rollup. */
  listEffectiveForEntities(
    workspaceId: string,
    entityIds: readonly string[]
  ): Promise<{ entity_id: string; catalog_code: string }[]>;
  listOverrides(workspaceId: string, entityIds: readonly string[]): Promise<OverrideDb[]>;
  /** Sets by hand whether the record is included, also where conditions did; null for no setting. */
  setOverride(
    workspaceId: string,
    entityId: string,
    code: string,
    included: boolean | null
  ): Promise<boolean>;
  /** The catalogs that have conditions, by code. */
  listRuleCatalogs(workspaceId: string): Promise<CatalogDb[]>;
  /** The workspaces with a catalog that has conditions. */
  listRuleWorkspaceIds(): Promise<string[]>;
  /** Everything set for the catalog, by record id. */
  listSettings(workspaceId: string, code: string): Promise<CatalogSettingDb[]>;
  /** Includes a record by the conditions. False when anything is set on it already. */
  placeByRule(workspaceId: string, entityId: string, code: string, at: Date): Promise<boolean>;
  /** Undoes `placeByRule`. False when the conditions did not include it. */
  removeByRule(workspaceId: string, entityId: string, code: string): Promise<boolean>;
  /** Turns inclusions by hand into those of the conditions, or the other way round. */
  markByRule(
    workspaceId: string,
    code: string,
    entityIds: readonly string[],
    byRule: boolean
  ): Promise<void>;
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
  /** The same records by type; types without any are left out. */
  countByType(
    workspaceId: string,
    within: readonly (readonly string[])[]
  ): Promise<CatalogTypeCountDb[]>;
  /** The active values for the catalog of records in it that are not archived, each once. */
  listCatalogValues(workspaceId: string, code: string): Promise<CatalogValueDb[]>;
  /** False when already a member by hand. Throws a `foreign` DatabaseError for an unknown entity or catalog. */
  addToCatalog(
    workspaceId: string,
    entityId: string,
    code: string,
    createdAt: Date
  ): Promise<boolean>;
  /** False when the entity was not in the catalog. */
  removeFromCatalog(workspaceId: string, entityId: string, code: string): Promise<boolean>;
};
