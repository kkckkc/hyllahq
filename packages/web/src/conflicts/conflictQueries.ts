import type {
  ConflictResolution,
  ConflictStatus,
  ValueConflict
} from '@hyllahq/api-types/conflictsContract';
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const CONFLICT_PAGE_SIZE = 25;

export type ConflictsSearch = {
  status?: ConflictStatus;
  /** Only the conflicts one import raised */
  job?: string;
  page?: number;
};

/** Every conflict query lives under this key, so one invalidation refreshes them all. */
export const conflictsKey = (workspace: string) => ['conflicts', workspace] as const;

export const conflictsQuery = (workspace: string, search: ConflictsSearch) =>
  queryOptions({
    queryKey: [...conflictsKey(workspace), 'list', search],
    queryFn: () =>
      api.conflicts.list({
        workspace,
        status: search.status ?? 'open',
        job: search.job,
        limit: CONFLICT_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * CONFLICT_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

/** Open conflicts, in all or raised by one import; polled so the sidebar keeps up with imports. */
export const openConflictCountQuery = (workspace: string, job?: string) =>
  queryOptions({
    queryKey: [...conflictsKey(workspace), 'count', job ?? null],
    queryFn: () => api.conflicts.count({ workspace, job }),
    refetchInterval: 30_000
  });

/**
 * Settles a conflict, then refreshes the conflicts and the values of records, since accepting or
 * rejecting changes which value shows.
 */
export const useResolveConflict = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decision: { id: string; resolution: ConflictResolution; revision: string }) =>
      api.conflicts.resolve({ workspace, ...decision }),
    onSettled: async (conflict?: ValueConflict) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: conflictsKey(workspace) }),
        queryClient.invalidateQueries({
          queryKey: conflict ? ['values', workspace, conflict.entity.id] : ['values', workspace]
        })
      ]);
    }
  });
};
