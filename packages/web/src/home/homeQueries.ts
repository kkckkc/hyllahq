import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const homeAttentionQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['home', workspace, 'attention'],
    queryFn: () => api.home.attention({ workspace })
  });

export const homeChannelsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['home', workspace, 'channels'],
    queryFn: () => api.home.channels({ workspace })
  });

export const homeActivityQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['home', workspace, 'activity'],
    queryFn: () => api.home.activity({ workspace, limit: 15 })
  });
