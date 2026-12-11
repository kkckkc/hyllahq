import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const membersQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['members', workspace],
    queryFn: () => api.members.list({ workspace })
  });

/** Users that hold no role in the workspace yet and match the text. */
export const candidatesQuery = (workspace: string, query: string) =>
  queryOptions({
    queryKey: ['members', workspace, 'candidates', query],
    queryFn: () => api.members.candidates({ workspace, query })
  });
