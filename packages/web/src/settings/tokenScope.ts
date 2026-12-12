import {
  type Access,
  beyondOwner,
  type Capability,
  type Grant,
  isScopable,
  narrowToOwner,
  SCOPABLE_CAPABILITIES
} from '@hyllahq/api-types/permissions';
import type { Role } from '@hyllahq/api-types/rolesContract';
import type { ServiceAccount } from '@hyllahq/api-types/serviceAccountsContract';
import { grantOf } from '../auth/grantOf';
import { isLimited, type Limit, type LimitReach } from '../members/limits';

/** What a service account may do, from the roles it holds. */
export const accountAccess = (
  account: Pick<ServiceAccount, 'roles' | 'scoped_roles'>,
  roles: readonly Pick<Role, 'id' | 'capabilities'>[]
): Access => {
  const capabilitiesOf = (id: string) => roles.find(role => role.id === id)?.capabilities ?? [];
  return {
    isAdmin: false,
    grants: [
      ...account.roles.map(role => ({ capabilities: capabilitiesOf(role) })),
      ...account.scoped_roles.map(({ role, ...limit }) =>
        grantOf({ capabilities: capabilitiesOf(role), ...limit })
      )
    ]
  };
};

/**
 * Whether a token limited like this can be given the capability: the check the server runs when
 * it issues one.
 */
export const mayHold = (owner: Access, capability: Capability, limit: Limit): boolean => {
  const limited = isLimited(limit);
  // Only what is about records can be limited
  if (limited && capability !== 'workspace.view' && !isScopable(capability)) return false;
  const requested: Grant = {
    capabilities: [capability],
    ...(limited
      ? {
          scope: {
            ...(limit.catalogs.length > 0 ? { catalogs: limit.catalogs } : {}),
            ...(limit.locales.length > 0 ? { locales: limit.locales } : {}),
            ...(limit.attribute_groups.length > 0
              ? { attributeGroups: limit.attribute_groups }
              : {})
          }
        }
      : {})
  };
  return beyondOwner(requested, narrowToOwner(requested, owner)).length === 0;
};

/** The catalogs, locales and attribute groups that the owner's record grants reach. */
export const reachOf = (owner: Access): LimitReach => {
  const grants = owner.grants.filter(grant =>
    SCOPABLE_CAPABILITIES.some(capability => grant.capabilities.includes(capability))
  );
  const reach = (dimension: 'catalogs' | 'locales' | 'attributeGroups') =>
    owner.isAdmin || grants.some(grant => grant.scope?.[dimension] === undefined)
      ? 'all'
      : [...new Set(grants.flatMap(grant => grant.scope?.[dimension] ?? []))];
  return {
    catalogs: reach('catalogs'),
    locales: reach('locales'),
    attribute_groups: reach('attributeGroups')
  };
};
