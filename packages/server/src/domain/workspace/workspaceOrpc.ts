import { type Access, authorize, CAPABILITIES } from '@hyllahq/api-types/permissions';
import { workspacesContract } from '@hyllahq/api-types/workspacesContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { toAccess } from './access';
import { orderRoleIds } from './roles';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(workspacesContract).$context<Context>().use(enforceAccess);

/** What the user holds in the whole workspace. Administrators hold everything. */
const wholeWorkspace = (access: Access) =>
  CAPABILITIES.filter(capability => authorize(access, capability));

const router = base.router({
  workspaces: {
    list: base.workspaces.list.handler(async ({ context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const grants = await db.workspaces.listUserGrants(user.id);
      const roles = await Promise.all(
        (await db.workspaces.listWorkspaces()).map(async workspace => ({
          id: workspace.id,
          roles: await db.workspaces.listRoles(workspace.id)
        }))
      );

      return (await db.workspaces.listWorkspaces()).flatMap(workspace => {
        const held = grants.filter(grant => grant.workspace_id === workspace.id);
        if (held.length === 0 && !user.is_admin) return [];
        const access = toAccess(user, held);
        return [
          {
            id: workspace.id,
            name: workspace.name,
            created_at: workspace.created_at.toISOString(),
            roles: orderRoleIds(
              held.map(grant => grant.role_id),
              roles.find(entry => entry.id === workspace.id)?.roles ?? []
            ),
            capabilities: wholeWorkspace(access),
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
          }
        ];
      });
    })
  }
});

export const createWorkspaceHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
