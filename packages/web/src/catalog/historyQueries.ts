import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const HISTORY_PAGE_SIZE = 25;

/** The versions of a record, newest first. */
export const historyListQuery = (entityId: string, page: number) =>
  queryOptions({
    queryKey: ['history', WORKSPACE, entityId, 'list', page],
    queryFn: () =>
      api.history.list({
        workspace: WORKSPACE,
        id: entityId,
        limit: HISTORY_PAGE_SIZE,
        offset: (page - 1) * HISTORY_PAGE_SIZE
      }),
    placeholderData: keepPreviousData
  });

/** What one version changed. */
export const historyVersionQuery = (entityId: string, sequence: number) =>
  queryOptions({
    queryKey: ['history', WORKSPACE, entityId, 'version', sequence],
    queryFn: () => api.history.get({ workspace: WORKSPACE, id: entityId, sequence })
  });

/** The net change from after version `from` up to and including version `to`. */
export const historyCompareQuery = (entityId: string, from: number, to: number) =>
  queryOptions({
    queryKey: ['history', WORKSPACE, entityId, 'compare', from, to],
    queryFn: () => api.history.compare({ workspace: WORKSPACE, id: entityId, from, to })
  });
