import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** The standard roles and the workspace's own, with how many users hold each. */
export const rolesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['roles', workspace],
    queryFn: () => api.roles.list({ workspace })
  });
