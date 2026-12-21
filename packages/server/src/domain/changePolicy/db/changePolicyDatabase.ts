/** Who must propose changes in a workspace instead of saving them. */
export type ChangePolicyDb = {
  role_ids: string[];
  user_ids: string[];
  attribute_group_ids: string[];
};

/** No method opens a transaction. */
export type ChangePolicyDatabase = {
  getPolicy(workspaceId: string): Promise<ChangePolicyDb>;
  /** Replaces the whole policy. A missing role, user or group throws a `foreign` DatabaseError. */
  setPolicy(workspaceId: string, policy: ChangePolicyDb): Promise<void>;
};
