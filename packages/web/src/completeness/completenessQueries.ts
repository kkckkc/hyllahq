import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

/** Keyed under the values so saving one refreshes the score. */
export const completenessQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['values', WORKSPACE, entityId, 'completeness'],
    queryFn: () => api.completeness.get({ workspace: WORKSPACE, id: entityId })
  });

export const completenessOverviewQuery = (entityTypeId: string | undefined) =>
  queryOptions({
    queryKey: ['completeness', 'overview', WORKSPACE, entityTypeId ?? null],
    queryFn: () =>
      api.completeness.overview({ workspace: WORKSPACE, entity_type_id: entityTypeId }),
    enabled: entityTypeId !== undefined
  });
