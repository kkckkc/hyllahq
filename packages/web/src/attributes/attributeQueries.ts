import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** Workspaces cannot be managed yet, so everything happens in the seeded one. */
export const WORKSPACE = 'default';

export const attributesQuery = queryOptions({
  queryKey: ['attributes', WORKSPACE],
  queryFn: () => api.attributes.list({ workspace: WORKSPACE, include_archived: 'true' })
});

export const attributeGroupsQuery = queryOptions({
  queryKey: ['attributeGroups', WORKSPACE],
  queryFn: () => api.attributeGroups.list({ workspace: WORKSPACE })
});

/** The message of a failed request, including what was wrong with the input. */
export const errorMessage = (error: unknown): string => {
  const issues = (error as { data?: { issues?: { message?: string }[] } } | null)?.data?.issues;
  const details = issues?.flatMap(issue => (issue.message ? [issue.message] : [])) ?? [];
  if (details.length > 0) return details.join('. ');
  return error instanceof Error ? error.message : 'Something went wrong';
};
