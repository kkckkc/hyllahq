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

/** The limits of a stored grant, if it has any. */
const scopeOf = (grant: GrantDb): Pick<Grant, 'scope'> => {
  const scope = {
    ...(grant.catalogs.length > 0 ? { catalogs: grant.catalogs } : {}),
    ...(grant.locales.length > 0 ? { locales: grant.locales } : {})
  };
  return Object.keys(scope).length > 0 ? { scope } : {};
};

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
