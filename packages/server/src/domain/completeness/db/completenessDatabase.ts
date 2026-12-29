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

export type CompletenessCategoryRow = CompletenessOverviewRow & {
  entity_type_id: string;
  category_id: string;
};

export type CompletenessOverviewFilter = {
  entity_type_id?: string;
  family_id?: string;
  /** Only entities that are in one of these catalogs. */
  in_catalogs?: readonly string[];
};

export type ChannelValidityRow = {
  channel: string;
  /** Scored, non-archived records that the channel is sent */
  records: number;
  /** Of those, the ones complete in every locale of the channel and without a rejection in it */
  valid: number;
  /** Of those, the ones with a rejection in the channel */
  rejected: number;
};

export type CatalogReadinessRow = {
  channel: string;
  locale: string;
  entity_type_id: string;
  /** Scored, non-archived records */
  records: number;
  /** Of those, the ones with every required value filled */
  complete: number;
  /** Of those, the ones that lack a value and are no variant */
  incomplete_products: number;
};

export type CompletenessDatabase = {
  /** Replaces every row of the entity. Run in a transaction. */
  replaceForEntity(workspaceId: string, entityId: string, rows: CompletenessRow[]): Promise<void>;
  listForEntity(workspaceId: string, entityId: string): Promise<CompletenessRow[]>;
  /**
   * Totals per channel and locale over the non-archived entities that match the filter. For a
   * channel with conditions they are of what it is sent.
   */
  overview(
    workspaceId: string,
    filter: CompletenessOverviewFilter
  ): Promise<CompletenessOverviewRow[]>;
  /** The same totals, split by the family of the entities. */
  overviewByFamily(
    workspaceId: string,
    filter: CompletenessOverviewFilter
  ): Promise<CompletenessFamilyRow[]>;
  /**
   * The same totals, split by category. A record counts in each category it is placed in and in
   * every category above those.
   */
  overviewByCategory(
    workspaceId: string,
    filter: CompletenessOverviewFilter
  ): Promise<CompletenessCategoryRow[]>;
  /**
   * For each channel, how many of the records it is sent are valid and rejected: the scored,
   * non-archived records in its catalog and their variants, or every one when it has no catalog,
   * that its conditions let through and that are also in the catalogs of the filter when it names some.
   */
  channelValidity(
    workspaceId: string,
    channels: readonly { code: string; catalog_code: string | null }[],
    filter: Pick<CompletenessOverviewFilter, 'in_catalogs'>
  ): Promise<ChannelValidityRow[]>;
  /**
   * How complete records are for these channels, by locale and record type: those that are in every
   * one of the sets of catalogs, as `countRecords` of the catalogs takes them, and that the
   * conditions of the channel let through.
   */
  catalogReadiness(
    workspaceId: string,
    channels: readonly string[],
    within: readonly (readonly string[])[]
  ): Promise<CatalogReadinessRow[]>;
  deleteAll(workspaceId: string): Promise<void>;
};
