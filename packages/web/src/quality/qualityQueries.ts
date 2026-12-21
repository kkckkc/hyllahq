import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** How often the record page asks again while the job server has yet to score the record. */
const PENDING_POLL_MS = 3_000;

/** Keyed under the values so saving one asks again. */
export const entityQualityQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, entityId, 'quality'],
    queryFn: () => api.quality.get({ workspace, id: entityId }),
    refetchInterval: query => (query.state.data?.pending ? PENDING_POLL_MS : false)
  });

export const criteriaQuery = (workspace: string, entityTypeId: string) =>
  queryOptions({
    queryKey: ['quality', workspace, 'criteria', entityTypeId],
    queryFn: () => api.quality.listCriteria({ workspace, entity_type_id: entityTypeId })
  });

export const qualityOverviewQuery = (workspace: string, entityTypeId: string | undefined) =>
  queryOptions({
    queryKey: ['quality', workspace, 'overview', entityTypeId ?? null],
    queryFn: () => api.quality.overview({ workspace, entity_type_id: entityTypeId }),
    enabled: entityTypeId !== undefined,
    // Scores change in the background
    staleTime: 0
  });

export const lowestQualityQuery = (
  workspace: string,
  entityTypeId: string,
  channel: string,
  locale: string
) =>
  queryOptions({
    queryKey: ['quality', workspace, 'lowest', entityTypeId, channel, locale],
    queryFn: () => api.quality.lowest({ workspace, entity_type_id: entityTypeId, channel, locale }),
    staleTime: 0
  });

export const ignoredWordsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['quality', workspace, 'ignoredWords'],
    queryFn: () => api.quality.listIgnoredWords({ workspace })
  });

export const qualitySettingsQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['quality', workspace, 'settings'],
    queryFn: () => api.quality.getSettings({ workspace })
  });
