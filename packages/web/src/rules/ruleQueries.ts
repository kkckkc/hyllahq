import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const rulesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['rules', workspace],
    queryFn: () => api.rules.list({ workspace })
  });
