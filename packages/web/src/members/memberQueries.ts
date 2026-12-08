import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const membersQuery = queryOptions({
  queryKey: ['members', WORKSPACE],
  queryFn: () => api.members.list({ workspace: WORKSPACE })
});

/** Users that hold no role in the workspace yet and match the text. */
export const candidatesQuery = (query: string) =>
  queryOptions({
    queryKey: ['members', WORKSPACE, 'candidates', query],
    queryFn: () => api.members.candidates({ workspace: WORKSPACE, query })
  });
