export type RequirementOwnerKind = 'entity_type' | 'family';

export type RequirementDb = {
  workspace_id: string;
  owner_kind: RequirementOwnerKind;
  owner_id: string;
  channel: string;
  attribute_id: string;
};

export type DocumentRequirementDb = {
  workspace_id: string;
  owner_kind: RequirementOwnerKind;
  owner_id: string;
  channel: string;
  role_code: string;
};

/** The channel and asset role of a required document; the owner is given separately. */
export type DocumentRequirementKey = Pick<DocumentRequirementDb, 'channel' | 'role_code'>;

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
  /** Every required document of the workspace, so callers can combine type and family rows. */
  listDocumentRequirements(workspaceId: string): Promise<DocumentRequirementDb[]>;
  /** Replaces the required documents of one owner. Unknown channels or roles throw `foreign`. */
  setDocumentRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: DocumentRequirementKey[]
  ): Promise<void>;
  /** Removes the required documents of an owner that is being deleted. */
  deleteDocumentRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ): Promise<void>;
};
