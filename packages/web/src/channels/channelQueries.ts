import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const channelsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['channels', workspace],
    queryFn: () => api.channels.list({ workspace })
  });
