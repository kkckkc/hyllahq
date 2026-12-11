import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const catalogsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['catalogs', workspace],
    queryFn: () => api.catalogs.list({ workspace })
  });
