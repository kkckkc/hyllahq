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

/** A stored grant as the shared permission check sees it. */
export const toGrant = (grant: GrantDb): Grant => ({
  capabilities: capabilitiesOf(grant.capabilities),
  ...(grant.catalogs.length > 0 ? { scope: { catalogs: grant.catalogs } } : {})
});

/** What a user may do in one workspace. Administrators may do everything. */
export const toAccess = (user: { is_admin: boolean }, grants: GrantDb[]): Access => ({
  isAdmin: user.is_admin,
  grants: grants.map(toGrant)
});
