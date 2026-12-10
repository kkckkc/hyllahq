import type { JobRun } from '@hyllahq/api-types/jobsContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const JOB_RUN_PAGE_SIZE = 25;
const POLL_MS = 5000;

export const jobRunStatuses = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled'
] as const satisfies readonly JobRun['status'][];

export type JobsSearch = {
  status?: JobRun['status'];
  type?: string;
  page?: number;
};

/** Every job query lives under this key, so one invalidation refreshes the page. */
export const jobsKey = ['jobs'] as const;

export const jobServersQuery = queryOptions({
  queryKey: [...jobsKey, 'servers'],
  queryFn: () => api.jobs.servers.list(),
  refetchInterval: POLL_MS
});

export const jobSchedulesQuery = queryOptions({
  queryKey: [...jobsKey, 'schedules'],
  queryFn: () => api.jobs.schedules.list(),
  refetchInterval: POLL_MS
});

export const jobRunsQuery = (search: JobsSearch) =>
  queryOptions({
    queryKey: [...jobsKey, 'runs', search],
    queryFn: () =>
      api.jobs.runs.list({
        status: search.status,
        job_type: search.type,
        limit: JOB_RUN_PAGE_SIZE,
        offset: ((search.page ?? 1) - 1) * JOB_RUN_PAGE_SIZE
      }),
    placeholderData: keepPreviousData,
    refetchInterval: POLL_MS
  });
