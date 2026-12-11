import {
  authorize,
  authorizeSomewhere,
  type Capability,
  isScopable
} from '@hyllahq/api-types/permissions';
import { redirect } from '@tanstack/react-router';
import { queryClient } from '../lib/queryClient';
import { accessOf, workspacesQuery } from './workspaceAccess';

/**
 * `beforeLoad` for a route in a workspace that is only for users holding the capability; others
 * go to the workspace's home. For what a grant can be limited to catalogs, holding it for some
 * catalogs is enough.
 */
export const requireCan =
  (capability: Capability) =>
  async <P extends { workspace: string }>({ params }: { params: P }) => {
    const workspaces = await queryClient.ensureQueryData(workspacesQuery);
    const access = accessOf(workspaces.find(workspace => workspace.id === params.workspace));
    const allowed =
      access !== undefined &&
      (isScopable(capability)
        ? authorizeSomewhere(access, capability)
        : authorize(access, capability));
    if (!allowed)
      throw redirect({
        to: '/$workspace',
        params: { workspace: params.workspace }
      });
  };
