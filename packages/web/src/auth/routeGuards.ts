import {
  authorize,
  authorizeSomewhere,
  type Capability,
  isScopable
} from '@hyllahq/api-types/permissions';
import { redirect } from '@tanstack/react-router';
import { WORKSPACE } from '../attributes/attributeQueries';
import { queryClient } from '../lib/queryClient';
import { accessOf, workspacesQuery } from './workspaceAccess';

/**
 * `beforeLoad` for a route that is only for users holding the capability; others go home. For
 * what a grant can be limited to catalogs, holding it for some catalogs is enough.
 */
export const requireCan = (capability: Capability) => async () => {
  const workspaces = await queryClient.ensureQueryData(workspacesQuery);
  const access = accessOf(workspaces.find(workspace => workspace.id === WORKSPACE));
  const allowed =
    access !== undefined &&
    (isScopable(capability)
      ? authorizeSomewhere(access, capability)
      : authorize(access, capability));
  if (!allowed) throw redirect({ to: '/' });
};
