import type { TransferKind, TransferRun } from '@hyllahq/api-types/transfersContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const TRANSFER_PAGE_SIZE = 25;
const POLL_MS = 2000;

export type TransfersSearch = {
  status?: TransferRun['status'];
  kind?: TransferKind;
  /** The run shown in the panel. */
  run?: string;
};

/** Every query of the page lives under this key, so one invalidation refreshes it. */
export const transfersKey = ['transfers', WORKSPACE] as const;

const isActive = (run: TransferRun) => run.status === 'queued' || run.status === 'running';

/** Polls while a run is queued or running. */
export const transferRunsQuery = (search: TransfersSearch) =>
  queryOptions({
    queryKey: [...transfersKey, 'runs', search.status, search.kind],
    queryFn: () =>
      api.transfers.runs.list({
        workspace: WORKSPACE,
        status: search.status,
        kind: search.kind,
        limit: TRANSFER_PAGE_SIZE,
        offset: 0
      }),
    placeholderData: keepPreviousData,
    refetchInterval: query => (query.state.data?.items.some(isActive) ? POLL_MS : POLL_MS * 5)
  });

export const transferRunQuery = (id: string) =>
  queryOptions({
    queryKey: [...transfersKey, 'run', id],
    queryFn: () => api.transfers.runs.get({ workspace: WORKSPACE, id }),
    refetchInterval: query => {
      const run = query.state.data;
      return run && isActive(run) ? POLL_MS : false;
    }
  });

export const transferErrorsQuery = (id: string, failed: number) =>
  queryOptions({
    // The failed count changes as errors are added
    queryKey: [...transfersKey, 'errors', id, failed],
    queryFn: () => api.transfers.runs.errors({ workspace: WORKSPACE, id, limit: 100 }),
    placeholderData: keepPreviousData
  });
