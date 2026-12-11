import { WORKSPACE_ROLE_IDS } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { isLimited } from './access';
import type { RoleDb } from './db/workspaceDatabase';

const standardOrder = (id: string) => {
  const index = (WORKSPACE_ROLE_IDS as readonly string[]).indexOf(id);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
};

/** Standard roles first, in the order they are defined, then custom roles by name. */
export const sortRoles = <T extends Pick<RoleDb, 'id' | 'label'>>(roles: T[]): T[] =>
  [...roles].sort(
    (a, b) => standardOrder(a.id) - standardOrder(b.id) || a.label.localeCompare(b.label)
  );

/** The ids in the order `sortRoles` gives, for a user's roles. */
export const orderRoleIds = (ids: string[], roles: Pick<RoleDb, 'id' | 'label'>[]): string[] =>
  sortRoles(roles.filter(role => ids.includes(role.id))).map(role => role.id);

/**
 * The people who hold `members.manage` for the whole workspace. Service accounts do not count,
 * since managing members needs a person signed in.
 */
const managers = async (db: DatabaseAdapter, workspace: string) => {
  const services = new Set((await db.auth.listServiceAccounts(workspace)).map(user => user.id));
  return new Set(
    (await db.workspaces.listMemberGrants(workspace))
      .filter(
        grant =>
          grant.capabilities.includes('members.manage') &&
          !isLimited(grant) &&
          !services.has(grant.user_id)
      )
      .map(grant => grant.user_id)
  ).size;
};

/**
 * Runs the change, and refuses it, rolling back with the transaction it is in, if it takes
 * `members.manage` from the last member who had it. A workspace with no manager to begin with is
 * left alone. Platform administrators can always manage, but should not have to.
 */
export const keepAManager = async (
  db: DatabaseAdapter,
  workspace: string,
  change: () => Promise<void>
) => {
  const before = await managers(db, workspace);
  await change();
  if (before > 0 && (await managers(db, workspace)) === 0) {
    throw new ORPCError('CONFLICT', {
      message: 'The workspace needs at least one member who can manage members'
    });
  }
};
