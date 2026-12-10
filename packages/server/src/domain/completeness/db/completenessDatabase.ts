export type CompletenessRow = {
  channel: string;
  /** '' when the required attributes are not localizable */
  locale: string;
  required: number;
  filled: number;
  /** Ids of the required attributes without a value */
  missing: string[];
};

export type CompletenessOverviewRow = {
  channel: string;
  locale: string;
  entities: number;
  /** Entities with every required value filled */
  complete: number;
  required: number;
  filled: number;
};

export type CompletenessFamilyRow = CompletenessOverviewRow & {
  entity_type_id: string;
  family_id: string;
};

export type CompletenessOverviewFilter = {
  entity_type_id?: string;
  family_id?: string;
  /** Only entities that are in one of these catalogs. */
  in_catalogs?: readonly string[];
};

export type CompletenessDatabase = {
  /** Replaces every row of the entity. Run in a transaction. */
  replaceForEntity(workspaceId: string, entityId: string, rows: CompletenessRow[]): Promise<void>;
  listForEntity(workspaceId: string, entityId: string): Promise<CompletenessRow[]>;
  /** Totals per channel and locale over the non-archived entities that match the filter. */
  overview(
    workspaceId: string,
    filter: CompletenessOverviewFilter
  ): Promise<CompletenessOverviewRow[]>;
  /** The same totals, split by the family of the entities. */
  overviewByFamily(
    workspaceId: string,
    filter: CompletenessOverviewFilter
  ): Promise<CompletenessFamilyRow[]>;
  deleteAll(workspaceId: string): Promise<void>;
};
