import type { TransferKind, TransferRun } from '@hyllahq/api-types/transfersContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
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
export const transfersKey = (workspace: string) => ['transfers', workspace] as const;

const isActive = (run: TransferRun) => run.status === 'queued' || run.status === 'running';

/** Polls while a run is queued or running. With `files`, only imports and exports are listed. */
export const transferRunsQuery = (workspace: string, search: TransfersSearch, files: boolean) =>
  queryOptions({
    queryKey: [...transfersKey(workspace), 'runs', search.status, search.kind, files],
    queryFn: () =>
      api.transfers.runs.list({
        workspace,
        status: search.status,
        kind: search.kind ?? (files ? 'import,export' : undefined),
        limit: TRANSFER_PAGE_SIZE,
        offset: 0
      }),
    placeholderData: keepPreviousData,
    refetchInterval: query => (query.state.data?.items.some(isActive) ? POLL_MS : POLL_MS * 5)
  });

export const transferRunQuery = (workspace: string, id: string) =>
  queryOptions({
    queryKey: [...transfersKey(workspace), 'run', id],
    queryFn: () => api.transfers.runs.get({ workspace, id }),
    refetchInterval: query => {
      const run = query.state.data;
      return run && isActive(run) ? POLL_MS : false;
    }
  });

export const transferErrorsQuery = (workspace: string, id: string, failed: number) =>
  queryOptions({
    // The failed count changes as errors are added
    queryKey: [...transfersKey(workspace), 'errors', id, failed],
    queryFn: () => api.transfers.runs.errors({ workspace, id, limit: 100 }),
    placeholderData: keepPreviousData
  });
