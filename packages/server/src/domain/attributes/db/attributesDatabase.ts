import type { AttributeType } from '@hyllahq/api-types/attributesContract';

export type AttributeGroupDb = {
  id: string;
  workspace_id: string;
  code: string;
  label: string;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
};

export type AttributeDb = {
  id: string;
  workspace_id: string;
  code: string;
  label: string;
  description: string;
  type: AttributeType;
  config: Record<string, unknown>;
  localizable: boolean;
  scopable: boolean;
  sort_order: number;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
};

/** Code and type are fixed when the attribute is created. */
export type AttributeDbUpdate = Pick<
  AttributeDb,
  | 'id'
  | 'workspace_id'
  | 'label'
  | 'description'
  | 'config'
  | 'localizable'
  | 'scopable'
  | 'sort_order'
  | 'archived'
> & { updated_at: Date };

export type AttributeMembershipDb = { attribute_id: string; group_id: string };

export type AttributesDatabase = {
  listAttributes(workspaceId: string, includeArchived: boolean): Promise<AttributeDb[]>;
  getAttribute(workspaceId: string, id: string): Promise<AttributeDb | null>;
  nextAttributeSortOrder(workspaceId: string): Promise<number>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createAttribute(attribute: AttributeDb): Promise<void>;
  updateAttribute(update: AttributeDbUpdate): Promise<boolean>;
  /** Which groups each attribute belongs to, in group order. */
  listMemberships(workspaceId: string): Promise<AttributeMembershipDb[]>;
  /** Replaces the groups of an attribute. Run in a transaction; unknown groups throw `foreign`. */
  setAttributeGroups(workspaceId: string, attributeId: string, groupIds: string[]): Promise<void>;

  listGroups(workspaceId: string): Promise<AttributeGroupDb[]>;
  getGroup(workspaceId: string, id: string): Promise<AttributeGroupDb | null>;
  nextGroupSortOrder(workspaceId: string): Promise<number>;
  /** Throws a DatabaseError with code `unique` when the code is taken. */
  createGroup(group: AttributeGroupDb): Promise<void>;
  updateGroup(
    update: Pick<AttributeGroupDb, 'id' | 'workspace_id' | 'label' | 'sort_order' | 'updated_at'>
  ): Promise<boolean>;
  /**
   * Attributes leave the group. A group used by an entity type or family cannot be deleted and
   * throws a `foreign` DatabaseError. Run in a transaction.
   */
  deleteGroup(workspaceId: string, id: string): Promise<boolean>;
};
