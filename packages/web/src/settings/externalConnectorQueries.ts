import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const aiUsageQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['ai-usage', workspace],
    queryFn: () => api.ai.usage({ workspace })
  });

export const externalConnectorsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['external-connectors', workspace],
    queryFn: () => api.externalConnectors.list({ workspace })
  });
