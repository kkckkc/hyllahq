import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { Labels } from '@hyllahq/api-types/modelLabels';

export type ScopeKind = 'global' | 'entity_type' | 'family' | 'plugin';

/** `scope_id` is null exactly when `scope_kind` is `global`. */
export type ScopeDb = { scope_kind: ScopeKind; scope_id: string | null };

export type AttributeGroupDb = {
  id: string;
  workspace_id: string;
  code: string;
  label: string;
  /** The name in other locales than the model language, which is what `label` is in. */
  labels: Labels;
  scope_kind: ScopeKind;
  scope_id: string | null;
  sort_order: number;
  /** The policy members without their own inherit, highest precedence first; null for none. */
  sources: string[] | null;
  created_at: Date;
  updated_at: Date;
};

export type AttributeDb = {
  id: string;
  workspace_id: string;
  code: string;
  label: string;
  /** The name in other locales than the model language, which is what `label` is in. */
  labels: Labels;
  description: string;
  type: AttributeType;
  config: Record<string, unknown>;
  scope_kind: ScopeKind;
  scope_id: string | null;
  localizable: boolean;
  scopable: boolean;
  /** Shown as a column in the list of records. */
  key_attribute: boolean;
  /** A variant below the owning level may set its own value. */
  overridable: boolean;
  /**
   * The sources that may write the attribute, highest precedence first; the first owns it. Null
   * to inherit the policy of its group, or the default. Stored as the JSON literal `null`.
   */
  sources: string[] | null;
  sort_order: number;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
};

/** To store; it has no translations unless they are given. */
export type NewAttributeDb = Omit<AttributeDb, 'labels'> & Partial<Pick<AttributeDb, 'labels'>>;
export type NewAttributeGroupDb = Omit<AttributeGroupDb, 'labels'> &
  Partial<Pick<AttributeGroupDb, 'labels'>>;

/** Translations are kept when left out. */
export type AttributeGroupDbUpdate = Pick<
  AttributeGroupDb,
  'id' | 'workspace_id' | 'label' | 'sort_order' | 'sources' | 'updated_at'
> &
  Partial<Pick<AttributeGroupDb, 'labels'>>;

/** Code and type are fixed when the attribute is created. Translations are kept when left out. */
export type AttributeDbUpdate = Pick<
  AttributeDb,
  | 'id'
  | 'workspace_id'
  | 'label'
  | 'description'
  | 'config'
  | 'localizable'
  | 'scopable'
  | 'key_attribute'
  | 'overridable'
  | 'sources'
  | 'sort_order'
  | 'archived'
> &
  Partial<Pick<AttributeDb, 'labels'>> & { updated_at: Date };

export type AttributeMembershipDb = { attribute_id: string; group_id: string };

export type AttributesDatabase = {
  listAttributes(workspaceId: string, includeArchived: boolean): Promise<AttributeDb[]>;
  getAttribute(workspaceId: string, id: string): Promise<AttributeDb | null>;
  /** Call inside a transaction. Reads the current definition and locks it until the transaction ends. */
  getAttributeForUpdate(workspaceId: string, id: string): Promise<AttributeDb | null>;
  nextAttributeSortOrder(workspaceId: string): Promise<number>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createAttribute(attribute: NewAttributeDb): Promise<void>;
  updateAttribute(update: AttributeDbUpdate): Promise<boolean>;
  /** Changes only the place of an attribute, so it does not undo other edits. */
  setAttributeSortOrder(
    workspaceId: string,
    id: string,
    sortOrder: number,
    updatedAt: Date
  ): Promise<boolean>;
  /** Only a migration changes the type, together with the settings that belong to it. */
  setAttributeType(
    workspaceId: string,
    id: string,
    type: string,
    config: Record<string, unknown>,
    updatedAt: Date
  ): Promise<boolean>;
  setAttributeScope(
    workspaceId: string,
    id: string,
    scope: ScopeDb,
    updatedAt: Date
  ): Promise<boolean>;
  /** Which groups each attribute belongs to, in group order. */
  listMemberships(workspaceId: string): Promise<AttributeMembershipDb[]>;
  /** Replaces the groups of an attribute. Run in a transaction; unknown groups throw `foreign`. */
  setAttributeGroups(workspaceId: string, attributeId: string, groupIds: string[]): Promise<void>;

  listGroups(workspaceId: string): Promise<AttributeGroupDb[]>;
  getGroup(workspaceId: string, id: string): Promise<AttributeGroupDb | null>;
  nextGroupSortOrder(workspaceId: string): Promise<number>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createGroup(group: NewAttributeGroupDb): Promise<void>;
  updateGroup(update: AttributeGroupDbUpdate): Promise<boolean>;
  /**
   * Attributes leave the group. A group used by an entity type or family cannot be deleted and
   * throws a `foreign` DatabaseError. Run in a transaction.
   */
  deleteGroup(workspaceId: string, id: string): Promise<boolean>;
  setGroupScope(workspaceId: string, id: string, scope: ScopeDb, updatedAt: Date): Promise<boolean>;
};
