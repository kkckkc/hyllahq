import type { AnomalyKind } from '@hyllahq/api-types/anomaliesContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** How often the page asks again while a requested scan has not finished. */
const SCANNING_POLL_MS = 2_000;

export type AnomalyFilters = {
  status: 'open' | 'dismissed';
  kind: AnomalyKind | '';
  entityTypeId: string;
  attributeId: string;
  page: number;
};

export const PAGE_SIZE = 50;

export const anomaliesQuery = (workspace: string, filters: AnomalyFilters) =>
  queryOptions({
    queryKey: ['anomalies', workspace, filters],
    queryFn: () =>
      api.anomalies.list({
        workspace,
        status: filters.status,
        page: filters.page,
        page_size: PAGE_SIZE,
        ...(filters.kind === '' ? {} : { kind: filters.kind }),
        ...(filters.entityTypeId === '' ? {} : { entity_type_id: filters.entityTypeId }),
        ...(filters.attributeId === '' ? {} : { attribute_id: filters.attributeId })
      }),
    refetchInterval: query => (query.state.data?.scanning ? SCANNING_POLL_MS : false),
    placeholderData: keepPreviousData,
    // Values change and scans run in the background
    staleTime: 0
  });
