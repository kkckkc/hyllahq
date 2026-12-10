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

/** Every family of every entity type, so the types with nothing scored can be left out. */
export const completenessByFamilyQuery = queryOptions({
  queryKey: ['completeness', 'byFamily', WORKSPACE],
  queryFn: () => api.completeness.byFamily({ workspace: WORKSPACE })
});
