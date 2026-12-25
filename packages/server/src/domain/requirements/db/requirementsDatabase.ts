import type { AssetKind } from '@hyllahq/api-types/assetsContract';

export type RequirementOwnerKind = 'entity_type' | 'family';

export type RequirementDb = {
  workspace_id: string;
  owner_kind: RequirementOwnerKind;
  owner_id: string;
  channel: string;
  attribute_id: string;
};

export type AssetRequirementDb = {
  workspace_id: string;
  owner_kind: RequirementOwnerKind;
  owner_id: string;
  channel: string;
  role_code: string;
  kind: AssetKind;
  min_count: number;
  /** Whether an unmet requirement blocks readiness; otherwise it only counts towards quality. */
  blocking: boolean;
};

/** What is required for a channel; the owner is given separately. */
export type AssetRequirementKey = Omit<
  AssetRequirementDb,
  'workspace_id' | 'owner_kind' | 'owner_id'
>;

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
  /** Every asset requirement of the workspace, so callers can combine type and family rows. */
  listAssetRequirements(workspaceId: string): Promise<AssetRequirementDb[]>;
  /** Replaces the asset requirements of one owner. Unknown channels or roles throw `foreign`. */
  setAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string,
    requirements: AssetRequirementKey[]
  ): Promise<void>;
  /** Removes the asset requirements of an owner that is being deleted. */
  deleteAssetRequirements(
    workspaceId: string,
    ownerKind: RequirementOwnerKind,
    ownerId: string
  ): Promise<void>;
};
