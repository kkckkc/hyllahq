import { authorize, narrowToOwner } from '@hyllahq/api-types/permissions';
import { defineHandler, HTTPError } from 'h3';
import type { DatabaseAdapter } from '../db/database';
import { withProposals } from '../domain/changePolicy/changePolicyService';
import { toAccess } from '../domain/workspace/access';
import type { AuthenticatedEvent } from './auth';

const WORKSPACE_PATH = /^\/api\/workspaces\/([^/]+)/;

/**
 * Everything under /workspaces/{workspace} is for members only. Administrators are members of
 * every workspace. Resolves what the user may do there once and leaves it on the event for
 * `enforceAccess` and the handlers to check.
 */
export const createWorkspaceAccessMiddleware = (db: DatabaseAdapter) =>
  defineHandler(async event => {
    const match = WORKSPACE_PATH.exec(event.url.pathname);
    if (!match) return;

    const workspaceId = decodeURIComponent(match[1] as string);
    const { user, principal } = (event as AuthenticatedEvent).context;
    // Checked first, so a token cannot be used to find out which workspaces exist
    if (principal?.kind === 'token' && principal.workspaceId !== workspaceId) {
      throw new HTTPError({
        status: 403,
        message: 'This token is for another workspace'
      });
    }
    if (!(await db.workspaces.getWorkspace(workspaceId))) {
      throw new HTTPError({ status: 404, message: 'Workspace not found' });
    }

    const grants = await db.workspaces.listUserGrants(user.id, workspaceId);
    const owned = await withProposals(db, workspaceId, user.id, grants, toAccess(user, grants));
    const access = principal?.kind === 'token' ? narrowToOwner(principal.grant, owned) : owned;
    if (!authorize(access, 'workspace.view')) {
      throw new HTTPError({
        status: 403,
        message: 'You are not a member of this workspace'
      });
    }

    event.context['access'] = access;
  });
