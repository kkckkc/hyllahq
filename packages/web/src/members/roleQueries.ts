import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

/** The standard roles and the workspace's own, with how many users hold each. */
export const rolesQuery = queryOptions({
  queryKey: ['roles', WORKSPACE],
  queryFn: () => api.roles.list({ workspace: WORKSPACE })
});
