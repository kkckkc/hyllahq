import { randomUUID } from 'node:crypto';
import { capabilityProblem, scopeProblem } from '@hyllahq/api-types/permissions';
import { type Role, rolesContract } from '@hyllahq/api-types/rolesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import { capabilitiesOf, isLimited } from './access';
import type { RoleDb } from './db/workspaceDatabase';
import { keepAManager, sortRoles } from './roles';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(rolesContract).$context<Context>().use(enforceAccess);

const auditContext = (context: Context, workspaceId: string) =>
  auditContextOf(context.event, workspaceId);

const toRole = (role: RoleDb): Role => ({
  id: role.id,
  label: role.label,
  description: role.description,
  is_system: role.is_system,
  capabilities: capabilitiesOf(role.capabilities),
  member_count: role.member_count
});

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const requireValid = (capabilities: Role['capabilities']) => {
  const problem = capabilityProblem(capabilities);
  if (problem) throw badRequest(problem);
};

/** What is logged of a role: its definition, never who holds it. */
const roleState = (role: RoleDb | undefined) =>
  role && {
    label: role.label,
    description: role.description,
    capabilities: role.capabilities
  };

const orLabelTaken = async <T>(work: Promise<T>) => {
  try {
    return await work;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', {
        message: 'A role with that name already exists'
      });
    }
    throw error;
  }
};

/** Standard roles are the same everywhere and cannot be changed. */
const requireCustom = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const role = found(await db.workspaces.getRole(workspace, id), 'Role not found');
  if (role.is_system) throw badRequest('Standard roles cannot be changed');
  return role;
};

/** Whether anyone holds the role limited to some catalogs, locales or attribute groups. */
const heldLimited = async (db: DatabaseAdapter, workspace: string, role: string) =>
  (await db.workspaces.listMemberGrants(workspace)).some(
    grant => grant.role_id === role && isLimited(grant)
  );

const router = base.router({
  roles: {
    list: base.roles.list.handler(async ({ input, context }) =>
      sortRoles(await context.db.workspaces.listRoles(input.workspace)).map(toRole)
    ),

    create: base.roles.create.handler(async ({ input, context }) => {
      requireValid(input.capabilities);
      const role: RoleDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        label: input.label,
        description: input.description,
        is_system: false,
        capabilities: [...new Set(input.capabilities)].sort(),
        member_count: 0,
        created_at: new Date()
      };
      await orLabelTaken(
        context.db.core.transaction(async tx => {
          await tx.workspaces.createRole(role);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'role',
              targetId: role.id,
              label: role.label,
              action: 'create',
              new: roleState(role)
            }
          ]);
        })
      );
      return toRole(role);
    }),

    update: base.roles.update.handler(async ({ input, context }) => {
      const before = await requireCustom(context.db, input.workspace, input.role);
      const capabilities = [...new Set(input.capabilities ?? before.capabilities)].sort();
      requireValid(capabilitiesOf(capabilities));
      // A role that is held limited to catalogs, locales or attribute groups must stay one that can be
      const problem = scopeProblem(capabilitiesOf(capabilities));
      if (problem !== null && (await heldLimited(context.db, input.workspace, before.id))) {
        throw new ORPCError('CONFLICT', {
          message: `${problem}. Some members hold the role limited to catalogs, locales or attribute groups`
        });
      }
      const changes = {
        label: input.label ?? before.label,
        description: input.description ?? before.description,
        capabilities
      };
      await orLabelTaken(
        context.db.core.transaction(async tx => {
          // Taking `members.manage` away from a role is taking it from everyone who holds it
          await keepAManager(tx, input.workspace, async () => {
            await tx.workspaces.updateRole(input.workspace, before.id, changes);
          });
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'role',
              targetId: before.id,
              label: changes.label,
              action: 'update',
              old: roleState(before),
              new: roleState({ ...before, ...changes })
            }
          ]);
        })
      );
      return toRole(
        found(await context.db.workspaces.getRole(input.workspace, before.id), 'Role not found')
      );
    }),

    delete: base.roles.delete.handler(async ({ input, context }) => {
      const before = await requireCustom(context.db, input.workspace, input.role);
      try {
        await context.db.core.transaction(async tx => {
          await tx.workspaces.deleteRole(input.workspace, before.id);
          await recordAudit(tx, auditContext(context, input.workspace), [
            {
              kind: 'role',
              targetId: before.id,
              label: before.label,
              action: 'delete',
              old: roleState(before)
            }
          ]);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'foreign') {
          throw new ORPCError('CONFLICT', {
            message: 'Users still hold the role'
          });
        }
        throw error;
      }
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as rolesRouter };

export const createRolesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
