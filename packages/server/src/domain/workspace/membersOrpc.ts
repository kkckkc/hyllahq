import type { WorkspaceMember } from '@hyllahq/api-types/membersContract';
import { membersContract } from '@hyllahq/api-types/membersContract';
import { WORKSPACE_ROLE_IDS } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { requireCapability } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found } from '../../utils/orpcHelpers';
import type { UserDbResult } from '../auth/db/authDatabase';
import type { MemberRoleDb } from './db/workspaceDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(membersContract).$context<Context>();
const requireManage = requireCapability('members.manage');

const CANDIDATE_LIMIT = 20;

const toMember = (user: UserDbResult, assignments: MemberRoleDb[]): WorkspaceMember => ({
  user_id: user.id,
  username: user.username,
  display_name: user.display_name,
  email: user.email,
  is_active: user.is_active,
  // In the order roles are defined, not assigned
  roles: WORKSPACE_ROLE_IDS.filter(role => assignments.some(a => a.role === role)),
  created_at: assignments[0]!.created_at.toISOString()
});

const loadMembers = async (db: DatabaseAdapter, workspace: string) => {
  const byUser = Map.groupBy(await db.workspaces.listMemberRoles(workspace), a => a.user_id);
  const users = await db.auth.listUsers();
  return users.flatMap(user => {
    const assignments = byUser.get(user.id);
    return assignments ? [toMember(user, assignments)] : [];
  });
};

const matches = (user: UserDbResult, query: string) =>
  [user.username, user.display_name, user.email ?? ''].some(value =>
    value.toLowerCase().includes(query)
  );

const router = base.router({
  members: {
    list: base.members.list
      .use(requireManage)
      .handler(({ input, context }) => loadMembers(context.db, input.workspace)),

    candidates: base.members.candidates.use(requireManage).handler(async ({ input, context }) => {
      const query = input.query.trim().toLowerCase();
      const memberIds = new Set(
        (await context.db.workspaces.listMemberRoles(input.workspace)).map(a => a.user_id)
      );
      return (await context.db.auth.listUsers())
        .filter(user => user.is_active && !memberIds.has(user.id) && matches(user, query))
        .sort((a, b) => a.display_name.localeCompare(b.display_name))
        .slice(0, CANDIDATE_LIMIT)
        .map(({ id, username, display_name, email }) => ({ id, username, display_name, email }));
    }),

    set: base.members.set.use(requireManage).handler(async ({ input, context }) => {
      const { db } = context;
      const user = found(await db.auth.getUser(input.user_id), 'User not found');
      await db.core.transaction(tx =>
        tx.workspaces.setMemberRoles(input.workspace, user.id, input.roles, new Date())
      );
      const assignments = (await db.workspaces.listMemberRoles(input.workspace)).filter(
        a => a.user_id === user.id
      );
      return toMember(user, assignments);
    }),

    remove: base.members.remove.use(requireManage).handler(async ({ input, context }) => {
      const { db } = context;
      await db.core.transaction(tx =>
        tx.workspaces.setMemberRoles(input.workspace, input.user_id, [], new Date())
      );
      return { ok: true };
    })
  }
});

export const createMembersHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
