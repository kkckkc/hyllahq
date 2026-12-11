import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const serviceAccountsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['service-accounts', workspace],
    queryFn: () => api.serviceAccounts.list({ workspace })
  });

export const serviceAccountTokensQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: ['service-accounts', workspace, id, 'tokens'],
    queryFn: () => api.serviceAccounts.listTokens({ workspace, id })
  });
