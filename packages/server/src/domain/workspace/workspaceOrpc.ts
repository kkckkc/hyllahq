import { CAPABILITIES, capabilitiesOf, WORKSPACE_ROLE_IDS } from '@hyllahq/api-types/permissions';
import { workspacesContract } from '@hyllahq/api-types/workspacesContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { createOrpcHandler } from '../../utils/orpcHandler';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(workspacesContract).$context<Context>();

const router = base.router({
  workspaces: {
    list: base.workspaces.list.handler(async ({ context }) => {
      const { db } = context;
      const { user } = context.event.context;
      const roleRows = await db.workspaces.listUserRoles(user.id);

      return (await db.workspaces.listWorkspaces()).flatMap(workspace => {
        const held = roleRows.filter(row => row.workspace_id === workspace.id).map(row => row.role);
        if (held.length === 0 && !user.is_admin) return [];
        return [
          {
            id: workspace.id,
            name: workspace.name,
            created_at: workspace.created_at.toISOString(),
            roles: WORKSPACE_ROLE_IDS.filter(role => held.includes(role)),
            capabilities: user.is_admin ? [...CAPABILITIES] : [...capabilitiesOf(held)]
          }
        ];
      });
    })
  }
});

export const createWorkspaceHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
