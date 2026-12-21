import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** Who must propose changes instead of saving them. */
export const changePolicyQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['changePolicy', workspace],
    queryFn: () => api.changePolicy.get({ workspace })
  });
