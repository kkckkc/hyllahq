import type {
  SetupStep,
  SetupStatus,
  WorkspaceColour,
  WorkspaceEnvironment
} from '@hyllahq/api-types/workspacesContract';

export type WorkspaceDb = {
  id: string;
  name: string;
  created_at: Date;
  /** What the workspace is for; null when it is not marked. */
  environment: WorkspaceEnvironment | null;
  /** Colour of the avatar; null when it gets one from the id. */
  avatar_colour: WorkspaceColour | null;
};

/** A workspace to create; it is unmarked and gets a colour from its id unless these are given. */
export type NewWorkspace = Omit<WorkspaceDb, 'environment' | 'avatar_colour'> &
  Partial<Pick<WorkspaceDb, 'environment' | 'avatar_colour'>>;

export type WorkspaceChanges = Partial<Pick<WorkspaceDb, 'environment' | 'avatar_colour'>>;

/** A role: a named set of capabilities. Standard roles belong to no workspace. */
export type RoleDb = {
  id: string;
  /** Null for the standard roles, which every workspace has. */
  workspace_id: string | null;
  label: string;
  description: string;
  is_system: boolean;
  /** Sorted. */
  capabilities: string[];
  /** How many users hold the role in the workspace asked about; 0 when not counted. */
  member_count: number;
  created_at: Date;
};

export type RoleChanges = Pick<RoleDb, 'label' | 'description' | 'capabilities'>;

/** A role given to a user in a workspace, with what the role grants and what it is limited to. */
export type GrantDb = {
  id: string;
  workspace_id: string;
  user_id: string;
  role_id: string;
  /** The capabilities of the role, sorted. */
  capabilities: string[];
  /** The catalogs the grant is limited to, sorted; empty when it covers the whole workspace. */
  catalogs: string[];
  /** The locales the grant is limited to, sorted; empty when it covers all locales. */
  locales: string[];
  /** The attribute groups (ids) the grant is limited to, sorted; empty when it covers all. */
  attribute_groups: string[];
  created_at: Date;
};

export type GrantInput = {
  role_id: string;
  /** Limits the grant to these catalogs; empty for the whole workspace. */
  catalogs: string[];
  /** Limits the grant to values at these locales; empty for all locales. */
  locales: string[];
  /** Limits the grant to values of attributes in these groups (ids); empty for all. */
  attribute_groups: string[];
};

export type WorkspaceDatabase = {
  listWorkspaces(): Promise<WorkspaceDb[]>;
  getWorkspace(id: string): Promise<WorkspaceDb | null>;
  /** Throws a DatabaseError with code `unique` when the id is taken. */
  createWorkspace(workspace: NewWorkspace): Promise<void>;
  /** Changes the fields given and keeps the others. False for an unknown workspace. */
  updateWorkspace(id: string, changes: WorkspaceChanges): Promise<boolean>;

  /** The standard roles and the workspace's own, with how many hold each there. */
  listSetupSteps(workspaceId: string): Promise<{ step: SetupStep; status: SetupStatus }[]>;
  setSetupStep(workspaceId: string, step: SetupStep, status: SetupStatus): Promise<void>;

  listRoles(workspaceId: string): Promise<RoleDb[]>;
  /** A standard role or one of the workspace's own. */
  getRole(workspaceId: string, id: string): Promise<RoleDb | null>;
  /** Throws a DatabaseError with code `unique` when the workspace has a role with the label. */
  createRole(role: RoleDb): Promise<void>;
  /** Replaces the capabilities too. False unless it is a custom role of the workspace. */
  updateRole(workspaceId: string, id: string, changes: RoleChanges): Promise<boolean>;
  /**
   * False unless it is a custom role of the workspace. Throws a `foreign` DatabaseError while
   * anyone holds the role, in any workspace.
   */
  deleteRole(workspaceId: string, id: string): Promise<boolean>;

  /** Every grant in the workspace, oldest first. */
  listMemberGrants(workspaceId: string): Promise<GrantDb[]>;
  /** The user's grants, in every workspace or just in one. */
  listUserGrants(userId: string, workspaceId?: string): Promise<GrantDb[]>;
  /**
   * Replaces the user's grants in the workspace; an empty list removes them. Grants to roles they
   * keep keep their date. Throws a `foreign` DatabaseError for an unknown workspace, user,
   * catalog, or a role that is neither a standard role nor one of this workspace's. Run it in a
   * transaction.
   */
  setMemberGrants(
    workspaceId: string,
    userId: string,
    grants: GrantInput[],
    at: Date
  ): Promise<void>;
  /** Like `setMemberGrants`, with every role covering the whole workspace. */
  setMemberRoles(workspaceId: string, userId: string, roleIds: string[], at: Date): Promise<void>;
};
