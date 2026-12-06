export type RequirementOwnerKind = 'entity_type' | 'family';

export type RequirementDb = {
  workspace_id: string;
  owner_kind: RequirementOwnerKind;
  owner_id: string;
  channel: string;
  attribute_id: string;
};

/** The attribute and channel of a requirement; the owner is given separately. */
export type RequirementKey = Pick<RequirementDb, 'channel' | 'attribute_id'>;

export type RequirementsDatabase = {
  /** Every requirement of the workspace, so callers can combine type and family rows. */
  listRequirements(workspaceId: string): Promise<RequirementDb[]>;
  /**
   * Replaces the requirements of one owner. Unknown channels or attributes throw a `foreign`
   * DatabaseError. Run in a transaction.
   */
  setRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: RequirementKey[]
  ): Promise<void>;
  /** Removes the requirements of an owner that is being deleted. */
  deleteRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ): Promise<void>;
};
