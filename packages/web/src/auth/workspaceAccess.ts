import {
  type Access,
  authorize,
  authorizeSomewhere,
  type Capability,
  type Resource
} from '@hyllahq/api-types/permissions';
import type { Workspace } from '@hyllahq/api-types/workspacesContract';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The workspaces the signed in user can use, with what they may do in each. */
export const workspacesQuery = queryOptions({
  queryKey: ['workspaces'],
  queryFn: () => api.workspaces.list()
});

/**
 * What the signed in user holds in the workspace, to run the same check as the server. The server
 * has already folded platform administrators into one grant that holds everything.
 */
export const accessOf = (workspace: Workspace | undefined): Access | undefined =>
  workspace && {
    isAdmin: false,
    grants: workspace.grants.map(grant => ({
      capabilities: grant.capabilities,
      ...(grant.catalogs.length > 0 || grant.locales.length > 0 || grant.attribute_groups.length > 0
        ? {
            scope: {
              ...(grant.catalogs.length > 0 ? { catalogs: grant.catalogs } : {}),
              ...(grant.locales.length > 0 ? { locales: grant.locales } : {}),
              ...(grant.attribute_groups.length > 0
                ? { attributeGroups: grant.attribute_groups }
                : {})
            }
          }
        : {})
    }))
  };

/** The workspace in the URL, as the signed in user sees it; undefined while it loads. */
export const useCurrentWorkspace = (): Workspace | undefined => {
  const id = useWorkspaceId();
  const { data } = useQuery(workspacesQuery);
  return data?.find(workspace => workspace.id === id);
};

/** The access of the signed in user in the current workspace; undefined while it loads. */
export const useAccess = (): Access | undefined => accessOf(useCurrentWorkspace());

/**
 * Whether the signed in user holds the capability in the current workspace, for the whole
 * workspace or, given a resource, for that record.
 */
export const useCan = (capability: Capability, resource?: Resource) => {
  const access = useAccess();
  return access !== undefined && authorize(access, capability, resource);
};

/** Whether the user holds the capability for the workspace or for any part of its data. */
export const useCanSomewhere = (capability: Capability) => {
  const access = useAccess();
  return access !== undefined && authorizeSomewhere(access, capability);
};
