import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const relationTypesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['relationTypes', workspace],
    queryFn: () => api.relationTypes.list({ workspace })
  });
