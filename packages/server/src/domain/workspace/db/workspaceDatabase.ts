export type WorkspaceDb = {
  id: string;
  name: string;
  created_at: Date;
};

export type MemberRoleDb = {
  workspace_id: string;
  user_id: string;
  role: string;
  created_at: Date;
};

export type WorkspaceDatabase = {
  listWorkspaces(): Promise<WorkspaceDb[]>;
  getWorkspace(id: string): Promise<WorkspaceDb | null>;

  /** Every role assignment in the workspace, oldest first. */
  listMemberRoles(workspaceId: string): Promise<MemberRoleDb[]>;
  /** The user's roles in every workspace. */
  listUserRoles(userId: string): Promise<MemberRoleDb[]>;
  /**
   * Replaces the user's roles in the workspace; an empty list removes them. Roles they keep
   * keep their date. Run it in a transaction.
   */
  setMemberRoles(workspaceId: string, userId: string, roles: string[], at: Date): Promise<void>;
};
