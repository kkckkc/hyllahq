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
import { grantOf } from './grantOf';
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
  workspace && { isAdmin: false, grants: workspace.grants.map(grantOf) };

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

/**
 * What the workspace's change policy requires of the signed in user: `all` when they may only
 * propose, and the attribute groups whose values everyone must propose. The server refuses a
 * direct write either way; this is for showing Propose instead of Save.
 */
export const useMustPropose = () => {
  const required = useCurrentWorkspace()?.must_propose;
  return {
    all: required?.all ?? false,
    attributeGroups: required?.attribute_groups ?? []
  };
};

/** Whether the user holds the capability for the workspace or for any part of its data. */
export const useCanSomewhere = (capability: Capability) => {
  const access = useAccess();
  return access !== undefined && authorizeSomewhere(access, capability);
};
