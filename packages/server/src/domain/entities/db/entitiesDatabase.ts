import type { TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type {
  AttributeFilter,
  EntityStatus,
  FacetValue,
  RecordReadiness
} from '@hyllahq/api-types/entitiesContract';
import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { IdentifierType, PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import type { ListingStatus, SignalKind } from '@hyllahq/api-types/signalsContract';

export type EntityTypeDb = {
  id: string;
  workspace_id: string;
  code: string;
  label: string;
  icon: EntityTypeIconId | null;
  /** The plugin that owns the type; null for types created by users. */
  plugin: string | null;
  /** The asset roles its records accept. */
  asset_roles: TypeAssetRoles;
  /** Whether its records can be placed in categories, and count in the category trees. */
  can_be_categorized: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
};

/** An external identifier the records of an entity type can have; `code` is its system. */
export type IdentifierTypeDb = IdentifierType & {
  workspace_id: string;
  entity_type_id: string;
  sort_order: number;
};

/** What identifies the records of an entity type; types without a choice have none. */
export type PrimaryIdentifierDb = { entity_type_id: string; identifier: PrimaryIdentifier };

/** The attribute that names the records of an entity type; types without a choice have none. */
export type TitleAttributeDb = { entity_type_id: string; attribute_id: string };

/** An attribute that the records of an entity type do not have, whichever group it is in. */
export type HiddenAttributeDb = { entity_type_id: string; attribute_id: string };

/** An attribute that the records of a family do not have, whichever group it is in. */
export type FamilyHiddenAttributeDb = { family_id: string; attribute_id: string };

export type FamilyDb = {
  id: string;
  workspace_id: string;
  entity_type_id: string;
  code: string;
  label: string;
  is_default: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
};

/** The system fields of an entity; these are columns, never attributes. */
export type EntityDb = {
  id: string;
  workspace_id: string;
  entity_type_id: string;
  family_id: string;
  parent_id: string | null;
  /** Set on every entity of a variant tree; the root picks it. */
  variant_definition_id: string | null;
  /** The axis values of a variant in canonical form; unique among siblings. */
  axis_key: string | null;
  status: EntityStatus;
  created_at: Date;
  updated_at: Date;
};

export type EntityFilter = {
  entity_type_id?: string;
  family_id?: string;
  /** Only entities in one of these families. */
  family_ids?: readonly string[];
  parent_id?: string;
  status?: EntityStatus;
  /** Only entities in this catalog. */
  catalog?: string;
  /** Only entities effectively in this catalog. Can be combined with in_catalogs. */
  root_catalog?: string;
  /** Only entities effectively in one of these catalogs. */
  in_catalogs?: readonly string[];
  /** Only the roots this search matches, and every variant below them. */
  matching_roots?: EntityMatchFilter;
  /** Only the named roots and their variants. */
  root_ids?: readonly string[];
};

/**
 * The values one grant covers: those of records in the catalogs, at the locales or at none, of
 * the attributes (ids). A part left out is unlimited; all parts that are set must match.
 */
export type ValueReachFilter = {
  catalogs?: readonly string[];
  locales?: readonly string[];
  attributes?: readonly string[];
};

export type EntityMatchFilter = {
  entity_type_id: string;
  /**
   * What is matched: records at the top of their tree, also when left out, or `variant` for those
   * at the lowest level, by what they hold or inherit. Categories and facets of attributes are
   * only about roots.
   */
  level?: 'root' | 'variant';
  /** Only entities that match at least one of these, each held to the same reach. */
  any_of?: readonly EntityCriteria[];
  /** Only these records. */
  ids?: readonly string[];
  /** Matches the id, external identifiers and active text values, ignoring case. */
  q?: string;
  status?: EntityStatus;
  /** Only entities in one of these families. */
  family_ids?: readonly string[];
  /** Only entities in this catalog. */
  catalog?: string;
  /** Only entities that are in one of these catalogs. */
  in_catalogs?: readonly string[];
  /** Only entities that, or whose variants, are in one of these categories or one below them. */
  category_ids?: readonly string[];
  /** Only entities that, with their variants, are in no category of this tree. */
  uncategorized_tree?: string;
  /** Only entities that, or whose variants, have an external identifier in this system. */
  identifier_system?: string;
  /**
   * Only entities in the channel's catalog; also the channel `attribute_filters` read, with the
   * values for its catalog where it has none of its own.
   */
  channel?: string;
  /** The locale `attribute_filters` read localised values in. */
  locale?: string;
  /** Each must be matched by a value the entity or a variant below it holds. */
  attribute_filters?: readonly AttributeFilter[];
  /** Only entities, or variants below them, with a translation into this locale that is outdated. */
  outdated_locale?: string;
  /** With `completeness_locale`: scores each record, and keeps those within the limits. */
  completeness_channel?: string;
  completeness_locale?: string;
  completeness_max?: number;
  completeness_min?: number;
  /** With both of the following: keeps the records the job server last found so. */
  readiness?: RecordReadiness;
  readiness_channel?: string;
  readiness_locale?: string;
  /**
   * With `signal_kind`: matches on the latest signal of the channel (and `signal_locale`) of the
   * entity or a variant below it, and `signal_sort` orders by the worst of them.
   */
  signal_channel?: string;
  signal_kind?: SignalKind;
  signal_locale?: string;
  signal_statuses?: readonly ListingStatus[];
  signal_min?: number;
  signal_max?: number;
  signal_sort?: 'asc' | 'desc';
  /** The locales signals may be read at, besides those about the whole channel; all when left out. */
  signal_reach?: readonly string[];
  /**
   * Limits what is matched and titled to the values that at least one entry covers in full. Leave
   * out for all values; an empty list covers none.
   */
  value_reach?: readonly ValueReachFilter[];
};

/** What is asked of an entity, besides its type and level and what the user may see. */
export type EntityCriteria = Omit<
  EntityMatchFilter,
  'entity_type_id' | 'level' | 'any_of' | 'in_catalogs' | 'signal_reach' | 'value_reach'
>;

/** One of the `any_of` as a search of its own: of the same entities, held to the same reach. */
export const alternativeOf = (
  { entity_type_id, level, in_catalogs, signal_reach, value_reach }: EntityMatchFilter,
  criteria: EntityCriteria
): EntityMatchFilter => ({
  ...criteria,
  entity_type_id,
  level,
  in_catalogs,
  signal_reach,
  value_reach
});

export type EntitySearchFilter = EntityMatchFilter & {
  limit: number;
  offset: number;
};

export type EntitySearchRow = {
  entity: EntityDb;
  family_label: string;
  /** The title of the entity, as `entityTitles` gives it; null when it has none. */
  title: string | null;
  /** Percentage for the requested completeness channel and locale; null when none was requested. */
  completeness: number | null;
  /** The worst latest value of the requested signal, of the entity or a variant; null when none. */
  signal: number | null;
};

/**
 * The most matching text values the quick search ranks. A word that matches more is too broad to
 * rank them all while someone types; identifiers and ids are never capped.
 */
export const QUICK_SEARCH_CANDIDATES = 5000;

/** `q` has at least `MIN_INDEXED_QUERY` characters. */
export type QuickSearchFilter = Pick<EntityMatchFilter, 'in_catalogs' | 'value_reach'> & {
  q: string;
  limit: number;
};

export type QuickSearchRow = {
  id: string;
  root_id: string;
  entity_type_id: string;
  /** The title of the root entity; null when it has none. */
  title: string | null;
  match: {
    kind: 'value' | 'identifier' | 'id';
    /** The attribute id or the identifier system; null for an id match. */
    source: string | null;
    /** `''` when the match is not in a localised value. */
    locale: string;
    text: string;
  };
};

/** The filter a facet is counted with: every one but its own. */
export const withoutFacet = (filter: EntityMatchFilter, facetId: string): EntityMatchFilter => {
  if (facetId === 'status') return { ...filter, status: undefined };
  if (facetId === 'family') return { ...filter, family_ids: undefined };
  if (facetId === 'category') {
    return { ...filter, category_ids: undefined, uncategorized_tree: undefined };
  }
  return {
    ...filter,
    attribute_filters: filter.attribute_filters?.filter(one => one.attribute_id !== facetId)
  };
};

/**
 * The filter without the catalog checks on values that its records already satisfy: when the
 * records are held to catalogs a grant covers, every value on that record itself is in the reach of that
 * grant. Checking it again for each value leads PostgreSQL to very slow plans.
 */
export const withoutImpliedReach = (filter: EntityMatchFilter): EntityMatchFilter => {
  const { in_catalogs: held, value_reach: reach } = filter;
  if (held === undefined || reach === undefined) return filter;
  const narrowed = reach.map(grant => {
    const { catalogs, ...rest } = grant;
    return catalogs !== undefined && held.every(code => catalogs.includes(code)) ? rest : grant;
  });
  // A grant without any limit left covers every value
  const unlimited = narrowed.some(grant => Object.keys(grant).length === 0);
  return { ...filter, value_reach: unlimited ? undefined : narrowed };
};

/** A range bound as a number, or null when it is compared as text, such as a date. */
export const numericBound = (bound: string) => {
  const number = Number(bound);
  return bound.trim() !== '' && Number.isFinite(number) ? number : null;
};

/** The shortest search the trigram index can answer; only old saved views hold shorter ones. */
export const MIN_INDEXED_QUERY = 3;

/** Escapes `%`, `_` and the escape character itself, for `LIKE ... ESCAPE '\'`. */
export const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

/** A stored primary identifier, of which one of the two is set. */
export type PrimaryIdentifierRow = {
  entity_type_id: string;
  attribute_id: string | null;
  identifier_type_code: string | null;
};

export const mapPrimaryIdentifier = (row: PrimaryIdentifierRow): PrimaryIdentifierDb => ({
  entity_type_id: row.entity_type_id,
  identifier:
    row.attribute_id === null
      ? { kind: 'identifier_type', code: row.identifier_type_code! }
      : { kind: 'attribute', attribute_id: row.attribute_id }
});

/** An attribute group attached to an entity type (a base group) or to a family. */
export type GroupLinkDb = { owner_id: string; group_id: string };

export type NewEntityTypeDb = Omit<EntityTypeDb, 'icon' | 'asset_roles' | 'can_be_categorized'> &
  Partial<Pick<EntityTypeDb, 'icon' | 'asset_roles' | 'can_be_categorized'>>;

export type EntityTypeUpdateDb = Pick<EntityTypeDb, 'id' | 'workspace_id' | 'updated_at'> &
  Partial<
    Pick<EntityTypeDb, 'label' | 'sort_order' | 'icon' | 'asset_roles' | 'can_be_categorized'>
  >;

export type EntitiesDatabase = {
  listEntityTypes(workspaceId: string): Promise<EntityTypeDb[]>;
  getEntityType(workspaceId: string, id: string): Promise<EntityTypeDb | null>;
  getEntityTypeByCode(workspaceId: string, code: string): Promise<EntityTypeDb | null>;
  nextEntityTypeSortOrder(workspaceId: string): Promise<number>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createEntityType(entityType: NewEntityTypeDb): Promise<void>;
  updateEntityType(update: EntityTypeUpdateDb): Promise<boolean>;
  /** Base groups, in group order. */
  listEntityTypeGroups(workspaceId: string): Promise<GroupLinkDb[]>;
  /** Replaces the base groups. Unknown groups throw a `foreign` DatabaseError. */
  setEntityTypeGroups(workspaceId: string, entityTypeId: string, groupIds: string[]): Promise<void>;

  /** Of one entity type, or of all, in their order. */
  listIdentifierTypes(workspaceId: string, entityTypeId?: string): Promise<IdentifierTypeDb[]>;
  /** The type, which cannot be deleted by others until the transaction ends. */
  lockIdentifierType(
    workspaceId: string,
    entityTypeId: string,
    code: string
  ): Promise<IdentifierTypeDb | null>;
  /** Added after the others. Throws a DatabaseError with code `unique` when the code is taken. */
  createIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>): Promise<void>;
  updateIdentifierType(identifierType: Omit<IdentifierTypeDb, 'sort_order'>): Promise<boolean>;
  deleteIdentifierType(workspaceId: string, entityTypeId: string, code: string): Promise<boolean>;
  /** How many entities of the type, variants and archived ones too, have identifiers per system. */
  countIdentifierUse(workspaceId: string, entityTypeId: string): Promise<Map<string, number>>;

  listPrimaryIdentifiers(workspaceId: string): Promise<PrimaryIdentifierDb[]>;
  /** Null removes it. Throws a `foreign` DatabaseError for an unknown attribute or identifier type. */
  setPrimaryIdentifier(
    workspaceId: string,
    entityTypeId: string,
    identifier: PrimaryIdentifier | null
  ): Promise<void>;
  /**
   * The primary identifier of each of these entities that has one itself, by entity id: the shared
   * value of the attribute, unless its family lacks it or it is out of `value_reach`, or the
   * oldest external identifier of the type. Inherited values are left out.
   */
  primaryIdentifiersOf(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'>
  ): Promise<Map<string, string>>;

  listTitleAttributes(workspaceId: string): Promise<TitleAttributeDb[]>;
  /** Null removes it. Throws a `foreign` DatabaseError for an unknown attribute. */
  setTitleAttribute(
    workspaceId: string,
    entityTypeId: string,
    attributeId: string | null
  ): Promise<void>;

  listHiddenAttributes(workspaceId: string): Promise<HiddenAttributeDb[]>;
  /** Replaces the hidden attributes. Unknown attributes throw a `foreign` DatabaseError. */
  setHiddenAttributes(
    workspaceId: string,
    entityTypeId: string,
    attributeIds: readonly string[]
  ): Promise<void>;

  listFamilies(workspaceId: string, entityTypeId?: string): Promise<FamilyDb[]>;
  getFamily(workspaceId: string, id: string): Promise<FamilyDb | null>;
  getDefaultFamily(workspaceId: string, entityTypeId: string): Promise<FamilyDb | null>;
  nextFamilySortOrder(workspaceId: string, entityTypeId: string): Promise<number>;
  /** Throws `unique` when the code is taken or the type already has a default family. */
  createFamily(family: FamilyDb): Promise<void>;
  updateFamily(
    update: Pick<FamilyDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ): Promise<boolean>;
  /** Throws a `foreign` DatabaseError while entities still belong to the family. */
  deleteFamily(workspaceId: string, id: string): Promise<boolean>;
  listFamilyGroups(workspaceId: string): Promise<GroupLinkDb[]>;
  setFamilyGroups(workspaceId: string, familyId: string, groupIds: string[]): Promise<void>;
  listFamilyHiddenAttributes(workspaceId: string): Promise<FamilyHiddenAttributeDb[]>;
  /** Replaces the hidden attributes. Unknown attributes throw a `foreign` DatabaseError. */
  setFamilyHiddenAttributes(
    workspaceId: string,
    familyId: string,
    attributeIds: readonly string[]
  ): Promise<void>;

  listEntities(workspaceId: string, filter: EntityFilter): Promise<EntityDb[]>;
  /** The ids of the entities the filter matches, in id order, after the given id. For paging. */
  listEntityIdsAfter(
    workspaceId: string,
    filter: EntityFilter,
    afterId: string | null,
    limit: number
  ): Promise<string[]>;
  /** Pages through the root entities of one type, or those of the asked level, in creation order; `total` ignores paging. */
  searchEntities(
    workspaceId: string,
    filter: EntitySearchFilter
  ): Promise<{ items: EntitySearchRow[]; total: number }>;
  /**
   * The entities of any type and variant level that hold a matching text value or external
   * identifier, or have the id, each once with its best match: exact matches first, then
   * prefixes, then the rest, root entities before variants. `in_catalogs` applies to each record.
   */
  quickSearchEntities(workspaceId: string, filter: QuickSearchFilter): Promise<QuickSearchRow[]>;
  /**
   * How many variants, of any type, are placed in one of these categories or one below them.
   * `in_catalogs` applies to each variant.
   */
  countVariantsInCategories(
    workspaceId: string,
    filter: Required<Pick<EntityMatchFilter, 'category_ids'>> &
      Pick<EntityMatchFilter, 'in_catalogs'>
  ): Promise<number>;
  /** The ids of every root entity, or those of the asked level, the search matches, in id order. */
  searchEntityIds(workspaceId: string, filter: EntityMatchFilter): Promise<string[]>;
  /**
   * Counts the matching root entities per value of each facet: `status`, `family`, `category`
   * (with those below it) or an attribute id. A facet leaves its own filter out.
   */
  countFacets(
    workspaceId: string,
    filter: EntityMatchFilter,
    facetIds: readonly string[]
  ): Promise<Record<string, FacetValue[]>>;
  /**
   * The title of each of these records that has one: its value of the title attribute of its type,
   * or else its first active text value, key attributes first. `value_reach` limits the values read.
   */
  entityTitles(
    workspaceId: string,
    ids: readonly string[],
    filter: Pick<EntityMatchFilter, 'value_reach'>
  ): Promise<Map<string, string>>;
  getEntity(workspaceId: string, id: string): Promise<EntityDb | null>;
  /** Reads the record under the transaction write lock. */
  getEntityForUpdate(workspaceId: string, id: string): Promise<EntityDb | null>;
  /** The entities among these ids, in no particular order; unknown ids are left out. */
  getEntities(workspaceId: string, ids: readonly string[]): Promise<EntityDb[]>;
  /**
   * Throws a `foreign` DatabaseError when the family is not of the entity's type, or the parent
   * does not exist or is of another type.
   */
  createEntity(entity: EntityDb): Promise<void>;
  updateEntity(
    update: Pick<
      EntityDb,
      'id' | 'workspace_id' | 'family_id' | 'status' | 'updated_at' | 'parent_id' | 'axis_key'
    > &
      Partial<Pick<EntityDb, 'variant_definition_id'>>
  ): Promise<boolean>;
  /**
   * Removes the entity with its resolved and candidate values, external identifiers, category
   * and catalog links and relations (either end); change history is kept. Throws a `foreign` DatabaseError
   * while the entity has children.
   */
  deleteEntity(workspaceId: string, id: string): Promise<boolean>;
};
