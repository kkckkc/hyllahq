import {
  CAPABILITIES,
  type Access,
  type Capability,
  type Grant
} from '@hyllahq/api-types/permissions';
import type { GrantDb } from './db/workspaceDatabase';

/** The capabilities this code knows among the stored names. */
export const capabilitiesOf = (capabilities: readonly string[]): Capability[] =>
  CAPABILITIES.filter(capability => capabilities.includes(capability));

/** The limits stored for a grant or a token, if there are any; an empty list is no limit. */
export const scopeOf = (limits: {
  catalogs: readonly string[];
  locales: readonly string[];
  attribute_groups: readonly string[];
}): Pick<Grant, 'scope'> => {
  const scope = {
    ...(limits.catalogs.length > 0 ? { catalogs: limits.catalogs } : {}),
    ...(limits.locales.length > 0 ? { locales: limits.locales } : {}),
    ...(limits.attribute_groups.length > 0 ? { attributeGroups: limits.attribute_groups } : {})
  };
  return Object.keys(scope).length > 0 ? { scope } : {};
};

/** Whether a stored grant is limited to some catalogs, locales or attribute groups. */
export const isLimited = (grant: GrantDb) =>
  grant.catalogs.length > 0 || grant.locales.length > 0 || grant.attribute_groups.length > 0;

/** A stored grant as the shared permission check sees it. */
export const toGrant = (grant: GrantDb): Grant => ({
  capabilities: capabilitiesOf(grant.capabilities),
  ...scopeOf(grant)
});

/** What a user may do in one workspace. Administrators may do everything. */
export const toAccess = (user: { is_admin: boolean }, grants: GrantDb[]): Access => ({
  isAdmin: user.is_admin,
  grants: grants.map(toGrant)
});
