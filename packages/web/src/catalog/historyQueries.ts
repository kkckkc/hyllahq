import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import type { HistoryFilter } from '@hyllahq/api-types/historyContract';
import { api } from '../lib/apiClient';

export const HISTORY_PAGE_SIZE = 25;

/** The versions of a record, newest first. */
export const historyListQuery = (
  workspace: string,
  entityId: string,
  page: number,
  filter: HistoryFilter = {}
) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'list', page, filter],
    queryFn: () =>
      api.history.list({
        workspace,
        id: entityId,
        ...filter,
        limit: HISTORY_PAGE_SIZE,
        offset: (page - 1) * HISTORY_PAGE_SIZE
      }),
    placeholderData: keepPreviousData,
    // Saving on another tab adds versions, so it is read again each time the tab opens
    staleTime: 0
  });

/** What each channel holds of a record. */
export const historyLiveQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'live'],
    queryFn: () => api.history.live({ workspace, id: entityId }),
    // Releases and deliveries run in the background
    staleTime: 0
  });

/** What one version changed. */
export const historyVersionQuery = (
  workspace: string,
  entityId: string,
  sequence: number,
  filter: HistoryFilter = {}
) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'version', sequence, filter],
    queryFn: () => api.history.get({ workspace, id: entityId, sequence, ...filter })
  });

/** What was set on the record as of a version. */
export const historyStateQuery = (workspace: string, entityId: string, sequence: number) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'state', sequence],
    queryFn: () => api.history.state({ workspace, id: entityId, sequence })
  });

/** The net change from version `from` to version `to`, or to the saved record without `to`. */
export const historyCompareQuery = (
  workspace: string,
  entityId: string,
  from: number,
  to?: number,
  filter: HistoryFilter = {}
) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'compare', from, to ?? 'now', filter],
    queryFn: () =>
      api.history.compare({
        workspace,
        id: entityId,
        from,
        ...filter,
        ...(to === undefined ? {} : { to })
      }),
    // What the record is now changes with every save; two versions never do
    ...(to === undefined ? { staleTime: 0 } : {})
  });
