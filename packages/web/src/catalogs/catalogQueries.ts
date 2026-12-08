import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const catalogsQuery = queryOptions({
  queryKey: ['catalogs', WORKSPACE],
  queryFn: () => api.catalogs.list({ workspace: WORKSPACE })
});
