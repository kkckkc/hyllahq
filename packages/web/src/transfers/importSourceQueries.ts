import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const importSourcesKey = ['importSources', WORKSPACE] as const;

export const importSourcesQuery = queryOptions({
  queryKey: importSourcesKey,
  queryFn: () => api.importSources.list({ workspace: WORKSPACE })
});
