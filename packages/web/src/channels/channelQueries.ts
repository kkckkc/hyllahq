import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const channelsQuery = queryOptions({
  queryKey: ['channels', WORKSPACE],
  queryFn: () => api.channels.list({ workspace: WORKSPACE })
});
