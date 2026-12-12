import { DEV_USER_SWITCHER_KEY_HEADER } from '@hyllahq/api-types/devContract';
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

export const devKeyHeaders = (key: string) => ({ [DEV_USER_SWITCHER_KEY_HEADER]: key });
