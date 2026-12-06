import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const relationTypesQuery = queryOptions({
  queryKey: ['relationTypes', WORKSPACE],
  queryFn: () => api.relationTypes.list({ workspace: WORKSPACE })
});
