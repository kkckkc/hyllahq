import { capabilitiesOf, isLimited } from './access';
import { scopeProblem } from '@hyllahq/api-types/permissions';
import type { WorkspaceMember } from '@hyllahq/api-types/membersContract';
import { membersContract } from '@hyllahq/api-types/membersContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { recordAudit } from '../audit/auditService';
import { found } from '../../utils/orpcHelpers';
import type { UserDbResult } from '../auth/db/authDatabase';
import type { GrantDb, RoleDb } from './db/workspaceDatabase';
import { keepAManager, orderRoleIds } from './roles';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(membersContract).$context<Context>().use(enforceAccess);

const CANDIDATE_LIMIT = 20;

const toMember = (
  user: UserDbResult,
  assignments: GrantDb[],
  roles: RoleDb[]
): WorkspaceMember => ({
  user_id: user.id,
  username: user.username,
  display_name: user.display_name,
  email: user.email,
  is_active: user.is_active,
  // In the order roles are defined, not assigned
  roles: orderRoleIds(
    assignments.filter(a => !isLimited(a)).map(a => a.role_id),
    roles
  ),
  scoped_roles: orderRoleIds(
    assignments.filter(isLimited).map(a => a.role_id),
    roles
  ).map(role => {
    const grant = assignments.find(a => a.role_id === role)!;
    return {
      role,
      catalogs: grant.catalogs,
      locales: grant.locales,
      attribute_groups: grant.attribute_groups
    };
  }),
  created_at: assignments[0]!.created_at.toISOString()
});

const loadMembers = async (db: DatabaseAdapter, workspace: string) => {
  const byUser = Map.groupBy(await db.workspaces.listMemberGrants(workspace), a => a.user_id);
  const users = await db.auth.listUsers();
  const roles = await db.workspaces.listRoles(workspace);
  return users.flatMap(user => {
    const assignments = byUser.get(user.id);
    return assignments ? [toMember(user, assignments, roles)] : [];
  });
};

const matches = (user: UserDbResult, query: string) =>
  [user.username, user.display_name, user.email ?? ''].some(value =>
    value.toLowerCase().includes(query)
  );

/**
 * What a member holds, as it is logged: the role and what it is limited to, by role. Attribute
 * groups are logged by code, which is what a reader of the log can make sense of.
 */
const heldBy = async (db: DatabaseAdapter, workspace: string, userId: string) => {
  const codes = new Map(
    (await db.attributes.listGroups(workspace)).map(group => [group.id, group.code])
  );
  return (await db.workspaces.listUserGrants(userId, workspace)).map(grant => ({
    role: grant.role_id,
    catalogs: grant.catalogs,
    locales: grant.locales,
    attribute_groups: grant.attribute_groups.map(id => codes.get(id) ?? id)
  }));
};

type Held = Awaited<ReturnType<typeof heldBy>>;

/** Logs the change of a member's access, given what they held before; nothing if it is the same. */
export const auditMember = async (
  tx: DatabaseAdapter,
  actor: string,
  workspace: string,
  user: UserDbResult,
  before: Held
) => {
  const after = await heldBy(tx, workspace, user.id);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await recordAudit(tx, { workspaceId: workspace, actor }, [
    {
      kind: 'member',
      targetId: user.id,
      label: user.display_name,
      action: before.length === 0 ? 'create' : after.length === 0 ? 'delete' : 'update',
      old: before.length === 0 ? undefined : { grants: before },
      new: after.length === 0 ? undefined : { grants: after }
    }
  ]);
};

const router = base.router({
  members: {
    list: base.members.list.handler(({ input, context }) =>
      loadMembers(context.db, input.workspace)
    ),

    candidates: base.members.candidates.handler(async ({ input, context }) => {
      const query = input.query.trim().toLowerCase();
      const memberIds = new Set(
        (await context.db.workspaces.listMemberGrants(input.workspace)).map(a => a.user_id)
      );
      return (await context.db.auth.listUsers())
        .filter(user => user.is_active && !memberIds.has(user.id) && matches(user, query))
        .sort((a, b) => a.display_name.localeCompare(b.display_name))
        .slice(0, CANDIDATE_LIMIT)
        .map(({ id, username, display_name, email }) => ({ id, username, display_name, email }));
    }),

    set: base.members.set.handler(async ({ input, context }) => {
      const { db } = context;
      const user = found(await db.auth.getUser(input.user_id), 'User not found');
      const limited = input.scoped_roles;
      const ids = [...input.roles, ...limited.map(grant => grant.role)];
      if (ids.length === 0)
        throw new ORPCError('BAD_REQUEST', { message: 'Give at least one role' });
      if (new Set(ids).size !== ids.length) {
        throw new ORPCError('BAD_REQUEST', {
          message:
            'A role is held either for the whole workspace or limited to catalogs, locales or attribute groups, not both'
        });
      }
      for (const grant of limited) {
        const role = await db.workspaces.getRole(input.workspace, grant.role);
        if (role === null) throw new ORPCError('BAD_REQUEST', { message: 'Unknown role' });
        const problem = scopeProblem(capabilitiesOf(role.capabilities));
        if (problem !== null) throw new ORPCError('BAD_REQUEST', { message: problem });
      }
      try {
        await db.core.transaction(async tx => {
          const before = await heldBy(tx, input.workspace, user.id);
          await keepAManager(tx, input.workspace, () =>
            tx.workspaces.setMemberGrants(
              input.workspace,
              user.id,
              [
                ...input.roles.map(role => ({
                  role_id: role,
                  catalogs: [],
                  locales: [],
                  attribute_groups: []
                })),
                ...limited.map(grant => ({
                  role_id: grant.role,
                  catalogs: grant.catalogs,
                  locales: grant.locales,
                  attribute_groups: grant.attribute_groups
                }))
              ],
              new Date()
            )
          );
          await auditMember(tx, context.event.context.user.id, input.workspace, user, before);
        });
      } catch (error) {
        // The user and the workspace are known, so what the database rejects is a role
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('BAD_REQUEST', {
            message: 'Unknown role, catalog, locale or attribute group'
          });
        }
        throw error;
      }
      const assignments = (await db.workspaces.listMemberGrants(input.workspace)).filter(
        a => a.user_id === user.id
      );
      return toMember(user, assignments, await db.workspaces.listRoles(input.workspace));
    }),

    remove: base.members.remove.handler(async ({ input, context }) => {
      const { db } = context;
      await db.core.transaction(async tx => {
        const before = await heldBy(tx, input.workspace, input.user_id);
        await keepAManager(tx, input.workspace, () =>
          tx.workspaces.setMemberRoles(input.workspace, input.user_id, [], new Date())
        );
        const user = await tx.auth.getUser(input.user_id);
        if (user)
          await auditMember(tx, context.event.context.user.id, input.workspace, user, before);
      });
      return { ok: true };
    })
  }
});

export const createMembersHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
