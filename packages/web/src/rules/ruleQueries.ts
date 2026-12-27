import type { RuleActivity } from '@hyllahq/api-types/rulesContract';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** Everything about rules is under this key, so one invalidation refreshes all of it. */
export const rulesKey = (workspace: string) => ['rules', workspace] as const;

export const rulesQuery = (workspace: string) =>
  queryOptions({
    queryKey: rulesKey(workspace),
    queryFn: () => api.rules.list({ workspace })
  });

/** Whether the rule is running over all records, or about to. */
export const isUnderWay = ({ last_run }: RuleActivity) =>
  last_run?.status === 'queued' || last_run?.status === 'running';

/** How many values each rule holds and how it last ran, kept up to date while one runs. */
export const ruleActivityQuery = (workspace: string) =>
  queryOptions({
    queryKey: [...rulesKey(workspace), 'activity'],
    queryFn: () => api.rules.activity({ workspace }),
    refetchInterval: ({ state }) => (state.data?.some(isUnderWay) ? 2_000 : 15_000)
  });

/** What the run at `at` could not work out. */
export const ruleRunErrorsQuery = (workspace: string, id: string, at: string) =>
  infiniteQueryOptions({
    queryKey: [...rulesKey(workspace), 'errors', id, at],
    queryFn: ({ pageParam }) => api.rules.runErrors({ workspace, id, after: pageParam }),
    initialPageParam: 0,
    getNextPageParam: ({ next }) => next
  });
