import { z } from 'zod';

/** What a user may do within one workspace. Code checks capabilities, never role names. */
export const CAPABILITIES = [
  'workspace.view',
  'data.edit',
  'schema.edit',
  'members.manage',
  'audit.view'
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type WorkspaceRoleDefinition = {
  name: string;
  description: string;
  capabilities: readonly Capability[];
};

/** Built-in roles. A user can hold several in a workspace; their capabilities add up. */
export const WORKSPACE_ROLES = {
  workspace_admin: {
    name: 'Workspace admin',
    description: 'Manages the schema, the data and who has access to the workspace.',
    capabilities: ['workspace.view', 'data.edit', 'schema.edit', 'members.manage', 'audit.view']
  },
  editor: {
    name: 'Editor',
    description: 'Creates and edits entities, values, relations and classification.',
    capabilities: ['workspace.view', 'data.edit']
  },
  viewer: {
    name: 'Viewer',
    description: 'Reads everything in the workspace.',
    capabilities: ['workspace.view']
  }
} as const satisfies Record<string, WorkspaceRoleDefinition>;

export type WorkspaceRole = keyof typeof WORKSPACE_ROLES;

export const WORKSPACE_ROLE_IDS = Object.keys(WORKSPACE_ROLES) as [
  WorkspaceRole,
  ...WorkspaceRole[]
];

export const workspaceRoleSchema = z.enum(WORKSPACE_ROLE_IDS);
export const capabilitySchema = z.enum(CAPABILITIES);

const isRole = (role: string): role is WorkspaceRole => role in WORKSPACE_ROLES;

/** The union of what the roles grant. Unknown roles grant nothing. */
export const capabilitiesOf = (roles: readonly string[]): Set<Capability> =>
  new Set(roles.filter(isRole).flatMap(role => WORKSPACE_ROLES[role].capabilities));
