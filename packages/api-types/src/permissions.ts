import { z } from 'zod';

/**
 * What a user may do within one workspace. Code checks capabilities, never role names.
 * `workspace.view` is entering the workspace and reading its schema and reference data;
 * `data.view` and `data.edit` are about records and are the only ones a grant can scope.
 */
export const CAPABILITIES = [
  'workspace.view',
  'data.view',
  'data.edit',
  'schema.edit',
  'members.manage',
  'audit.view'
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/** How a capability is named and described to the people who give them out. */
export const CAPABILITY_INFO: Record<Capability, { label: string; description: string }> = {
  'workspace.view': {
    label: 'Enter the workspace',
    description: 'See the workspace and read its schema and reference data.'
  },
  'data.view': { label: 'View records', description: 'Read records, their values and relations.' },
  'data.edit': {
    label: 'Edit records',
    description: 'Create, change and delete records, values, relations and classification.'
  },
  'schema.edit': {
    label: 'Edit the schema',
    description:
      'Manage attributes, entity types, families, categories, locales, channels and catalogs.'
  },
  'members.manage': {
    label: 'Manage members',
    description: 'Give users access to the workspace and manage roles.'
  },
  'audit.view': { label: 'View the audit log', description: 'Read who changed what and when.' }
};

/**
 * Why a role with these capabilities cannot be limited to catalogs, or null if it can. Only what
 * is about records can be limited; the rest is for the whole workspace.
 */
export const scopeProblem = (capabilities: readonly Capability[]): string | null => {
  const wholeWorkspace = capabilities.filter(
    capability => capability !== 'workspace.view' && !isScopable(capability)
  );
  if (wholeWorkspace.length === 0) return null;
  const names = wholeWorkspace.map(capability => `"${CAPABILITY_INFO[capability].label}"`);
  return `Only access to records can be limited to catalogs, and the role also allows ${names.join(', ')}`;
};

/**
 * Why a set of capabilities cannot make a role, or null if it can. A role must let the user in,
 * and editing records needs seeing them.
 */
export const capabilityProblem = (capabilities: readonly Capability[]): string | null => {
  if (!capabilities.includes('workspace.view')) {
    return `A role needs "${CAPABILITY_INFO['workspace.view'].label}", or its members cannot use the workspace`;
  }
  if (capabilities.includes('data.edit') && !capabilities.includes('data.view')) {
    return `"${CAPABILITY_INFO['data.edit'].label}" needs "${CAPABILITY_INFO['data.view'].label}"`;
  }
  return null;
};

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
    capabilities: [
      'workspace.view',
      'data.view',
      'data.edit',
      'schema.edit',
      'members.manage',
      'audit.view'
    ]
  },
  editor: {
    name: 'Editor',
    description: 'Creates and edits entities, values, relations and classification.',
    capabilities: ['workspace.view', 'data.view', 'data.edit']
  },
  viewer: {
    name: 'Viewer',
    description: 'Reads everything in the workspace.',
    capabilities: ['workspace.view', 'data.view']
  }
} as const satisfies Record<string, WorkspaceRoleDefinition>;

export type WorkspaceRole = keyof typeof WORKSPACE_ROLES;

export const WORKSPACE_ROLE_IDS = Object.keys(WORKSPACE_ROLES) as [
  WorkspaceRole,
  ...WorkspaceRole[]
];

export const capabilitySchema = z.enum(CAPABILITIES);

const isRole = (role: string): role is WorkspaceRole => role in WORKSPACE_ROLES;

/** The capabilities a grant can be limited to a part of the data for. */
export const SCOPABLE_CAPABILITIES = ['data.view', 'data.edit'] as const satisfies Capability[];

/**
 * Restrictions on a grant. A dimension left out is unrestricted; dimensions combine with AND.
 * Only `catalogs` exists so far; locale and attribute group will be added the same way.
 */
export type GrantScope = {
  catalogs?: readonly string[];
};

/** What one role assignment lets a user do, and where. */
export type Grant = {
  capabilities: readonly Capability[];
  scope?: GrantScope;
};

/** What a user may do in one workspace. Platform administrators may do everything. */
export type Access = {
  isAdmin: boolean;
  grants: readonly Grant[];
};

/** The thing a check is about. Leave it out for workspace-level checks. */
export type Resource = {
  /** The catalogs the record is in; a variant has those of its root. */
  catalogs?: readonly string[];
};

/** Whether a grant can be limited to a part of the data for the capability. */
export const isScopable = (capability: Capability) =>
  (SCOPABLE_CAPABILITIES as readonly string[]).includes(capability);

const isUnscoped = (grant: Grant) => grant.scope?.catalogs === undefined;

const covers = (grant: Grant, resource: Resource): boolean => {
  const allowed = grant.scope?.catalogs;
  if (allowed === undefined) return true;
  return (resource.catalogs ?? []).some(catalog => allowed.includes(catalog));
};

/**
 * The one permission check, shared by the API and the UI. Without a resource it asks about the
 * workspace as a whole, which a scoped grant never satisfies; use `authorizeSomewhere` to ask
 * whether the user can do something for at least part of the data.
 */
export const authorize = (access: Access, capability: Capability, resource?: Resource): boolean => {
  if (access.isAdmin) return true;
  const holding = access.grants.filter(grant => grant.capabilities.includes(capability));
  // Any grant lets the user in, however narrow its scope
  if (capability === 'workspace.view') return holding.length > 0;
  if (!isScopable(capability)) return holding.some(isUnscoped);
  return holding.some(
    grant => isUnscoped(grant) || (resource !== undefined && covers(grant, resource))
  );
};

/** Whether the user holds the capability for the workspace or for any part of it. */
export const authorizeSomewhere = (access: Access, capability: Capability): boolean =>
  access.isAdmin || access.grants.some(grant => grant.capabilities.includes(capability));

/** The catalogs the capability reaches: `'all'`, or the codes of the catalogs it is limited to. */
export const scopeOf = (access: Access, capability: Capability): 'all' | string[] => {
  if (authorize(access, capability)) return 'all';
  const catalogs = access.grants
    .filter(grant => grant.capabilities.includes(capability))
    .flatMap(grant => grant.scope?.catalogs ?? []);
  return [...new Set(catalogs)].sort();
};

/** The grants a set of built-in role names amount to. Unknown roles grant nothing. */
export const grantsOf = (roles: readonly string[]): Grant[] =>
  roles.filter(isRole).map(role => ({ capabilities: WORKSPACE_ROLES[role].capabilities }));
