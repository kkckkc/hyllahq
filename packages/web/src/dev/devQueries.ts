import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const devConfigQuery = queryOptions({
  queryKey: ['dev', 'config'],
  queryFn: async () => {
    try {
      return await api.dev.config();
    } catch {
      return { userSwitcherEnabled: false };
    }
  },
  staleTime: Number.POSITIVE_INFINITY,
  retry: false
});

export const devUsersQuery = queryOptions({
  queryKey: ['dev', 'users'],
  queryFn: () => api.dev.listUsers()
});
