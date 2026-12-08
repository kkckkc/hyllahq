import type { Capability } from '@hyllahq/api-types/permissions';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

/** The workspaces the signed in user can use, with what they may do in each. */
export const workspacesQuery = queryOptions({
  queryKey: ['workspaces'],
  queryFn: () => api.workspaces.list()
});

/** Whether the signed in user holds the capability in the current workspace. */
export const useCan = (capability: Capability) => {
  const { data } = useQuery(workspacesQuery);
  return (
    data?.find(workspace => workspace.id === WORKSPACE)?.capabilities.includes(capability) === true
  );
};
