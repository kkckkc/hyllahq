import { z } from 'zod';

/**
 * What a user may do within one workspace. Code checks capabilities, never role names.
 * `workspace.view` is entering the workspace and reading its schema and reference data;
 * `data.view`, `data.edit` and `data.approve` are about records and are the only ones a grant can scope.
 */
export const CAPABILITIES = [
  'workspace.view',
  'data.view',
  'data.edit',
  'data.approve',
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
  'data.view': {
    label: 'View records',
    description: 'Read records, their values and relations.'
  },
  'data.edit': {
    label: 'Edit records',
    description: 'Create, change and delete records, values, relations and classification.'
  },
  'data.approve': {
    label: 'Approve changes',
    description: 'Accept or reject proposed changes to values.'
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
  'audit.view': {
    label: 'View the audit log',
    description: 'Read who changed what and when.'
  }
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
  return `Only access to records can be limited to catalogs, locales or attribute groups, and the role also allows ${names.join(', ')}`;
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
  if (capabilities.includes('data.approve') && !capabilities.includes('data.view')) {
    return `"${CAPABILITY_INFO['data.approve'].label}" needs "${CAPABILITY_INFO['data.view'].label}"`;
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
      'data.approve',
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
export const SCOPABLE_CAPABILITIES = [
  'data.view',
  'data.edit',
  'data.approve'
] as const satisfies Capability[];

/**
 * Restrictions on a grant. A dimension left out is unrestricted; dimensions combine with AND.
 * Attribute group will be added the same way.
 *
 * `catalogs` limits which records a user can see and edit: those in the listed catalogs. Of their
 * values, only those of the listed catalogs and of their channels can be changed; shared values, which
 * other catalogs show too, are for reading only.
 *
 * `locales` limits which values a user can see and edit: those at the listed locales, plus
 * locale-independent values for reading only. A grant limited to locales never edits a record
 * as such (create, delete, move, relations), only values at its locales.
 */
export type GrantScope = {
  catalogs?: readonly string[];
  locales?: readonly string[];
  /**
   * Limits which attributes' values a user can see and edit: those in the listed groups (any one
   * group is enough), plus attributes in no group for reading only. Like locales, a grant limited
   * to attribute groups never edits a record as such, only values.
   */
  attributeGroups?: readonly string[];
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
  /** Set when the workspace's change policy makes this user propose instead of saving. */
  proposals?: ProposalRequirement;
};

/**
 * What a workspace's change policy requires of a user. `all` is set when the user is named by the
 * policy or holds a named role: nothing is saved directly. Values of attributes in the groups
 * must be proposed by everyone.
 */
export type ProposalRequirement = {
  all: boolean;
  attributeGroups: readonly string[];
};

/** The thing a check is about. Leave it out for workspace-level checks. */
export type Resource = {
  /** The catalogs the record is in; a variant has those of its root. */
  catalogs?: readonly string[];
  /**
   * The locale of a value. `''` is a locale-independent value. Leave it out when the check is
   * about the record rather than one of its values.
   */
  locale?: string;
  /**
   * The groups of the attribute of a value; empty when it is in no group. Leave it out when the
   * check is about the record rather than one of its values.
   */
  attributeGroups?: readonly string[];
  /**
   * The catalog a value belongs to: the one it is specific to or, for a channel's value, the one the
   * channel is in. `''` is a shared value. Leave it out when the check is about the record.
   */
  valueCatalog?: string;
};

/** Whether a grant can be limited to a part of the data for the capability. */
export const isScopable = (capability: Capability) =>
  (SCOPABLE_CAPABILITIES as readonly string[]).includes(capability);

const isUnscoped = (grant: Grant) =>
  grant.scope?.catalogs === undefined &&
  grant.scope?.locales === undefined &&
  grant.scope?.attributeGroups === undefined;

const coversCatalogs = (grant: Grant, capability: Capability, resource: Resource): boolean => {
  const allowed = grant.scope?.catalogs;
  if (allowed === undefined) return true;
  // Shared values and those of other catalogs can be read, never changed
  if (
    resource.valueCatalog !== undefined &&
    capability !== 'data.view' &&
    !allowed.includes(resource.valueCatalog)
  ) {
    return false;
  }
  return (resource.catalogs ?? []).some(catalog => allowed.includes(catalog));
};

const coversLocale = (grant: Grant, capability: Capability, resource: Resource): boolean => {
  const allowed = grant.scope?.locales;
  if (allowed === undefined) return true;
  // Locale-independent values and the record itself can be read, never changed
  if (resource.locale === undefined || resource.locale === '') return capability === 'data.view';
  return allowed.includes(resource.locale);
};

const coversAttribute = (grant: Grant, capability: Capability, resource: Resource): boolean => {
  const allowed = grant.scope?.attributeGroups;
  if (allowed === undefined) return true;
  // The record itself and an attribute in no group can be read, never changed
  if (resource.attributeGroups === undefined || resource.attributeGroups.length === 0) {
    return capability === 'data.view';
  }
  return resource.attributeGroups.some(group => allowed.includes(group));
};

const covers = (grant: Grant, capability: Capability, resource: Resource): boolean =>
  coversCatalogs(grant, capability, resource) &&
  coversLocale(grant, capability, resource) &&
  coversAttribute(grant, capability, resource);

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
    grant => isUnscoped(grant) || (resource !== undefined && covers(grant, capability, resource))
  );
};

/** Whether the user holds the capability for the workspace or for any part of it. */
export const authorizeSomewhere = (access: Access, capability: Capability): boolean =>
  access.isAdmin || access.grants.some(grant => grant.capabilities.includes(capability));

/**
 * The catalogs the capability reaches for records: `'all'`, or the codes of the catalogs it is
 * limited to. A grant limited to locales can read records but not edit them, so it only counts
 * for `data.view`. Use `localesOf` for which values of a record can be reached.
 */
export const scopeOf = (access: Access, capability: Capability): 'all' | string[] => {
  if (authorize(access, capability)) return 'all';
  const reaching = access.grants.filter(
    grant =>
      grant.capabilities.includes(capability) &&
      (capability === 'data.view' ||
        (grant.scope?.locales === undefined && grant.scope?.attributeGroups === undefined))
  );
  if (reaching.some(grant => grant.scope?.catalogs === undefined)) return 'all';
  const catalogs = reaching.flatMap(grant => grant.scope?.catalogs ?? []);
  return [...new Set(catalogs)].sort();
};

/**
 * The locales at which the user holds the capability for a record in the given catalogs: `'all'`,
 * or the codes of the locales. Locale-independent values are not included; they are readable for
 * `data.view` by anyone who holds it for the record.
 */
export const localesOf = (
  access: Access,
  capability: Capability,
  resource: Resource = {}
): 'all' | string[] => {
  if (access.isAdmin) return 'all';
  const reaching = access.grants.filter(
    grant => grant.capabilities.includes(capability) && coversCatalogs(grant, capability, resource)
  );
  if (reaching.some(grant => grant.scope?.locales === undefined)) return 'all';
  return [...new Set(reaching.flatMap(grant => grant.scope?.locales ?? []))].sort();
};

/**
 * The locales at which the user holds the capability for some record: `'all'`, or the union of
 * the locales of the grants that hold it. Use `localesOf` when the record is known.
 */
export const localesAnywhere = (access: Access, capability: Capability): 'all' | string[] => {
  if (access.isAdmin) return 'all';
  const holding = access.grants.filter(grant => grant.capabilities.includes(capability));
  if (holding.some(grant => grant.scope?.locales === undefined)) return 'all';
  return [...new Set(holding.flatMap(grant => grant.scope?.locales ?? []))].sort();
};

/** One grant's limits on records and on the locales of their values; a limit left out is none. */
export type CatalogLocaleScope = { catalogs?: readonly string[]; locales?: readonly string[] };

/**
 * The catalogs and locales the user can read values in, grant by grant: `'all'`, or one entry per
 * grant. A grant's catalogs and locales hold together, so the limits of different grants never add
 * up to a pair none of them covers. Limits on attribute groups are left out. For lists of values
 * per record and locale, such as scores, that must agree with what the record itself shows.
 */
export const catalogLocaleScopesOf = (access: Access): 'all' | CatalogLocaleScope[] => {
  if (access.isAdmin) return 'all';
  const holding = access.grants.filter(grant => grant.capabilities.includes('data.view'));
  if (
    holding.some(grant => grant.scope?.catalogs === undefined && grant.scope?.locales === undefined)
  ) {
    return 'all';
  }
  const scopes = new Map<string, CatalogLocaleScope>();
  for (const grant of holding) {
    const catalogs =
      grant.scope?.catalogs === undefined ? undefined : [...grant.scope.catalogs].sort();
    const locales =
      grant.scope?.locales === undefined ? undefined : [...grant.scope.locales].sort();
    const scope = {
      ...(catalogs === undefined ? {} : { catalogs }),
      ...(locales === undefined ? {} : { locales })
    };
    scopes.set(JSON.stringify([catalogs ?? null, locales ?? null]), scope);
  }
  return [...scopes.values()];
};

/**
 * The attribute groups at which the user holds the capability for a record in the given
 * catalogs: `'all'`, or the codes (ids) of the groups. Attributes in no group are readable for
 * `data.view` by anyone who holds it for the record, and never reached through a group.
 */
export const attributeGroupsOf = (
  access: Access,
  capability: Capability,
  resource: Resource = {}
): 'all' | string[] => {
  if (access.isAdmin) return 'all';
  const reaching = access.grants.filter(
    grant => grant.capabilities.includes(capability) && coversCatalogs(grant, capability, resource)
  );
  if (reaching.some(grant => grant.scope?.attributeGroups === undefined)) return 'all';
  return [...new Set(reaching.flatMap(grant => grant.scope?.attributeGroups ?? []))].sort();
};

/** The attribute groups at which the user holds the capability for some record. */
export const attributeGroupsAnywhere = (
  access: Access,
  capability: Capability
): 'all' | string[] => {
  if (access.isAdmin) return 'all';
  const holding = access.grants.filter(grant => grant.capabilities.includes(capability));
  if (holding.some(grant => grant.scope?.attributeGroups === undefined)) return 'all';
  return [...new Set(holding.flatMap(grant => grant.scope?.attributeGroups ?? []))].sort();
};

/**
 * Whether an attribute in the given groups is in reach of a group list from `attributeGroupsOf`.
 * An attribute in no group is only reached when the list is `'all'`; callers that read it
 * (`data.view`) treat it as reachable themselves.
 */
export const isAttributeReached = (
  reach: 'all' | readonly string[],
  groups: readonly string[]
): boolean => reach === 'all' || groups.some(group => reach.includes(group));

/** The codes two limits allow together; `undefined` is no limit. */
const combineScopes = (a: readonly string[] | undefined, b: readonly string[] | undefined) => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return a.filter(catalog => b.includes(catalog));
};

/**
 * What a token may do: its own grant, narrowed to what its owner may do now. A token never gets
 * more than the user, so losing access takes it from their tokens too, and it is never an
 * administrator.
 */
export const narrowToOwner = (token: Grant, owner: Access): Access => {
  const grants: Grant[] = [];
  const ownerGrants: readonly Grant[] = owner.isAdmin
    ? [{ capabilities: token.capabilities }]
    : owner.grants;
  for (const held of ownerGrants) {
    const capabilities = token.capabilities.filter(capability =>
      held.capabilities.includes(capability)
    );
    if (capabilities.length === 0) continue;
    const catalogs = combineScopes(token.scope?.catalogs, held.scope?.catalogs);
    const locales = combineScopes(token.scope?.locales, held.scope?.locales);
    const attributeGroups = combineScopes(
      token.scope?.attributeGroups,
      held.scope?.attributeGroups
    );
    // The limits have nothing in common, so the grant reaches nothing
    if (catalogs?.length === 0 || locales?.length === 0 || attributeGroups?.length === 0) continue;
    const scope = {
      ...(catalogs === undefined ? {} : { catalogs }),
      ...(locales === undefined ? {} : { locales }),
      ...(attributeGroups === undefined ? {} : { attributeGroups })
    };
    grants.push({
      capabilities,
      ...(Object.keys(scope).length > 0 ? { scope } : {})
    });
  }
  return {
    isAdmin: false,
    grants,
    ...(owner.proposals === undefined ? {} : { proposals: owner.proposals })
  };
};

/**
 * The capabilities a grant asks for that its owner would not give it, given what the owner may
 * give: their access narrowed to the request. Used for tokens and webhooks.
 */
export const beyondOwner = (requested: Grant, owned: Access) =>
  requested.capabilities.filter((capability: Capability) => {
    const holding = owned.grants.filter(grant => grant.capabilities.includes(capability));
    // Every combination of catalog, locale and attribute group asked for must be reached by some
    // grant. A dimension left out asks for all of it, which only a grant without that limit gives.
    const ALL = undefined;
    const catalogs = requested.scope?.catalogs ?? [ALL];
    const locales = requested.scope?.locales ?? [ALL];
    const groups = requested.scope?.attributeGroups ?? [ALL];
    const reaches = (limit: readonly string[] | undefined, code: string | undefined) =>
      limit === undefined || (code !== undefined && limit.includes(code));
    return !catalogs.every(catalog =>
      locales.every(locale =>
        groups.every(group =>
          holding.some(
            grant =>
              reaches(grant.scope?.catalogs, catalog) &&
              reaches(grant.scope?.locales, locale) &&
              reaches(grant.scope?.attributeGroups, group)
          )
        )
      )
    );
  });

/** The grants a set of built-in role names amount to. Unknown roles grant nothing. */
export const grantsOf = (roles: readonly string[]): Grant[] =>
  roles.filter(isRole).map(role => ({ capabilities: WORKSPACE_ROLES[role].capabilities }));
