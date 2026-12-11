import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const importSourcesKey = (workspace: string) => ['importSources', workspace] as const;

export const importSourcesQuery = (workspace: string) =>
  queryOptions({
    queryKey: importSourcesKey(workspace),
    queryFn: () => api.importSources.list({ workspace })
  });
