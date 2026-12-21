import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const externalConnectorsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['external-connectors', workspace],
    queryFn: () => api.externalConnectors.list({ workspace })
  });
