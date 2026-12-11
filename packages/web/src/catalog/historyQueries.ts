import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const HISTORY_PAGE_SIZE = 25;

/** The versions of a record, newest first. */
export const historyListQuery = (workspace: string, entityId: string, page: number) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'list', page],
    queryFn: () =>
      api.history.list({
        workspace,
        id: entityId,
        limit: HISTORY_PAGE_SIZE,
        offset: (page - 1) * HISTORY_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

/** What one version changed. */
export const historyVersionQuery = (workspace: string, entityId: string, sequence: number) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'version', sequence],
    queryFn: () => api.history.get({ workspace, id: entityId, sequence })
  });

/** The net change from after version `from` up to and including version `to`. */
export const historyCompareQuery = (
  workspace: string,
  entityId: string,
  from: number,
  to: number
) =>
  queryOptions({
    queryKey: ['history', workspace, entityId, 'compare', from, to],
    queryFn: () => api.history.compare({ workspace, id: entityId, from, to })
  });
