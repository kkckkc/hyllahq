import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const localesQuery = queryOptions({
  queryKey: ['locales', WORKSPACE],
  queryFn: () => api.locales.list({ workspace: WORKSPACE })
});
