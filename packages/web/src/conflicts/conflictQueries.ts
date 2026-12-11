import type {
  ConflictResolution,
  ConflictStatus,
  ValueConflict
} from '@hyllahq/api-types/conflictsContract';
import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const CONFLICT_PAGE_SIZE = 25;

export type ConflictsSearch = {
  status?: ConflictStatus;
  /** Only the conflicts one import raised */
  job?: string;
  page?: number;
};

/** Every conflict query lives under this key, so one invalidation refreshes them all. */
export const conflictsKey = ['conflicts', WORKSPACE] as const;

export const conflictsQuery = (search: ConflictsSearch) =>
  queryOptions({
    queryKey: [...conflictsKey, 'list', search],
    queryFn: () =>
      api.conflicts.list({
        workspace: WORKSPACE,
        status: search.status ?? 'open',
        job: search.job,
        limit: CONFLICT_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * CONFLICT_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

/** Open conflicts, in all or raised by one import; polled so the sidebar keeps up with imports. */
export const openConflictCountQuery = (job?: string) =>
  queryOptions({
    queryKey: [...conflictsKey, 'count', job ?? null],
    queryFn: () => api.conflicts.count({ workspace: WORKSPACE, job }),
    refetchInterval: 30_000
  });

/**
 * Settles a conflict, then refreshes the conflicts and the values of records, since accepting or
 * rejecting changes which value shows.
 */
export const useResolveConflict = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, resolution }: { id: string; resolution: ConflictResolution }) =>
      api.conflicts.resolve({ workspace: WORKSPACE, id, resolution }),
    onSettled: async (conflict?: ValueConflict) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: conflictsKey }),
        queryClient.invalidateQueries({
          queryKey: conflict ? ['values', WORKSPACE, conflict.entity.id] : ['values', WORKSPACE]
        })
      ]);
    }
  });
};
