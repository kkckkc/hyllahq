import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const apiTokensQuery = queryOptions({
  queryKey: ['api-tokens'],
  queryFn: () => api.apiTokens.list()
});
