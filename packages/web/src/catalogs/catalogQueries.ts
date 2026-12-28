import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const catalogsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace],
    queryFn: () => api.catalogs.list({ workspace })
  });

/** How many records are in the workspace and in each catalog. */
export const catalogSizesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace, 'sizes'],
    queryFn: () => api.catalogs.sizes({ workspace })
  });
