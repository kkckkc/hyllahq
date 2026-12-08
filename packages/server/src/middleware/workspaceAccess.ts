import { CAPABILITIES, capabilitiesOf } from '@hyllahq/api-types/permissions';
import { defineHandler, HTTPError } from 'h3';
import type { DatabaseAdapter } from '../db/database';
import type { AuthenticatedEvent } from './auth';

const WORKSPACE_PATH = /^\/api\/workspaces\/([^/]+)/;

/**
 * Everything under /workspaces/{workspace} is for members only. Administrators are members of
 * every workspace. Resolves what the user may do and leaves it on the event for procedures to
 * check.
 */
export const createWorkspaceAccessMiddleware = (db: DatabaseAdapter) =>
  defineHandler(async event => {
    const match = WORKSPACE_PATH.exec(event.url.pathname);
    if (!match) return;

    const workspaceId = decodeURIComponent(match[1] as string);
    const { user } = (event as AuthenticatedEvent).context;
    if (!(await db.workspaces.getWorkspace(workspaceId))) {
      throw new HTTPError({ status: 404, message: 'Workspace not found' });
    }

    const roles = (await db.workspaces.listUserRoles(user.id))
      .filter(assignment => assignment.workspace_id === workspaceId)
      .map(assignment => assignment.role);
    const capabilities = user.is_admin ? new Set(CAPABILITIES) : capabilitiesOf(roles);
    if (!capabilities.has('workspace.view')) {
      throw new HTTPError({ status: 403, message: 'You are not a member of this workspace' });
    }

    event.context['capabilities'] = capabilities;
  });
