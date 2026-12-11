import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const localesQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['locales', workspace],
    queryFn: () => api.locales.list({ workspace })
  });
