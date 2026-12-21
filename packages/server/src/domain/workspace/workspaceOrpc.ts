import { listInstalledPlugins } from '../../plugins/serverPlugin';
import { syncPlugins } from '../../plugins/syncPlugins';
import { seedAssetRoles } from '../assets/defaultAssetRoles';
import { type Access, authorize, CAPABILITIES } from '@hyllahq/api-types/permissions';
import { type SetupProgress, workspacesContract } from '@hyllahq/api-types/workspacesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { toAccess } from './access';
import type { WorkspaceDb } from './db/workspaceDatabase';
import { auditMember } from './membersOrpc';
import { proposalsFor } from '../changePolicy/changePolicyService';
import { orderRoleIds } from './roles';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
type User = AuthenticatedEvent['context']['user'];

const base = implement(workspacesContract).$context<Context>().use(enforceAccess);

/** What the user holds in the whole workspace. Administrators hold everything. */
const wholeWorkspace = (access: Access) =>
  CAPABILITIES.filter(capability => authorize(access, capability));

/** The workspace as the user sees it, or null when they cannot use it. */
const toWorkspace = async (db: DatabaseAdapter, user: User, workspace: WorkspaceDb) => {
  const held = await db.workspaces.listUserGrants(user.id, workspace.id);
  if (held.length === 0 && !user.is_admin) return null;
  const access = toAccess(user, held);
  const proposals = await proposalsFor(db, workspace.id, user.id, held);
  return {
    id: workspace.id,
    name: workspace.name,
    created_at: workspace.created_at.toISOString(),
    environment: workspace.environment,
    avatar_colour: workspace.avatar_colour,
    roles: orderRoleIds(
      held.map(grant => grant.role_id),
      await db.workspaces.listRoles(workspace.id)
    ),
    capabilities: wholeWorkspace(access),
    ...(proposals === undefined
      ? {}
      : {
          must_propose: { all: proposals.all, attribute_groups: [...proposals.attributeGroups] }
        }),
    // What the web needs to run the same check as the server. Administrators hold
    // everything, so they get one grant that says so.
    grants: user.is_admin
      ? [
          {
            capabilities: [...CAPABILITIES],
            catalogs: [],
            locales: [],
            attribute_groups: []
          }
        ]
      : access.grants.map((grant, index) => ({
          capabilities: [...grant.capabilities],
          catalogs: [...(held[index]?.catalogs ?? [])],
          locales: [...(held[index]?.locales ?? [])],
          attribute_groups: [...(held[index]?.attribute_groups ?? [])]
        }))
  };
};

// Setup spans both schema and member management.
const requireSetupAccess = (context: Context) => {
  const access = context.event.context.access;
  if (!access || !authorize(access, 'schema.edit')) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to do this' });
  }
};

const router = base.router({
  workspaces: {
    list: base.workspaces.list.handler(async ({ context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const workspaces = await Promise.all(
        (await db.workspaces.listWorkspaces()).map(workspace => toWorkspace(db, user, workspace))
      );
      return workspaces.flatMap(workspace => (workspace === null ? [] : [workspace]));
    }),

    create: base.workspaces.create.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const workspace = {
        id: input.id,
        name: input.name,
        created_at: new Date(),
        environment: input.environment ?? null,
        avatar_colour: input.avatar_colour ?? null
      };
      try {
        await db.core.transaction(async tx => {
          await tx.workspaces.createWorkspace(workspace);
          await seedAssetRoles(tx, workspace.id, workspace.created_at);
          await syncPlugins(tx, listInstalledPlugins(), workspace.id);
          // The creator manages the new workspace, and stays in it should they lose admin rights
          await tx.workspaces.setMemberRoles(
            workspace.id,
            user.id,
            ['workspace_admin'],
            workspace.created_at
          );
          await auditMember(tx, user.id, workspace.id, user, []);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', {
            message: 'A workspace with this id already exists'
          });
        }
        throw error;
      }
      const created = await toWorkspace(db, user, workspace);
      if (created === null) throw new Error('The creator cannot see the new workspace');
      return created;
    }),

    update: base.workspaces.update.handler(async ({ input, context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const { environment, avatar_colour } = input;
      const changes = {
        ...(environment === undefined ? {} : { environment }),
        ...(avatar_colour === undefined ? {} : { avatar_colour })
      };
      if (!(await db.workspaces.updateWorkspace(input.workspace, changes))) {
        throw new ORPCError('NOT_FOUND', { message: 'Workspace not found' });
      }
      const workspace = await db.workspaces.getWorkspace(input.workspace);
      const updated = workspace && (await toWorkspace(db, user, workspace));
      if (!updated) throw new ORPCError('NOT_FOUND', { message: 'Workspace not found' });
      return updated;
    }),

    getSetup: base.workspaces.getSetup.handler(async ({ input, context }) => {
      requireSetupAccess(context);
      const progress: SetupProgress = {
        locales: 'pending',
        erp_import: 'pending',
        data_model: 'pending',
        channels: 'pending',
        invitations: 'pending'
      };
      for (const { step, status } of await context.db.workspaces.listSetupSteps(input.workspace)) {
        progress[step] = status;
      }
      return progress;
    }),

    setSetupStep: base.workspaces.setSetupStep.handler(async ({ input, context }) => {
      requireSetupAccess(context);
      await context.db.workspaces.setSetupStep(input.workspace, input.step, input.status);
      return { ok: true };
    })
  }
});

export const createWorkspaceHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
