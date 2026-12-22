import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** Keyed under the values so saving one refreshes the score. */
export const completenessQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['values', workspace, entityId, 'completeness'],
    queryFn: () => api.completeness.get({ workspace, id: entityId })
  });

export const completenessOverviewQuery = (workspace: string, entityTypeId: string | undefined) =>
  queryOptions({
    queryKey: ['completeness', 'overview', workspace, entityTypeId ?? null],
    queryFn: () => api.completeness.overview({ workspace, entity_type_id: entityTypeId }),
    enabled: entityTypeId !== undefined
  });

/** Every family of every entity type, so the types with nothing scored can be left out. */
export const completenessByFamilyQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['completeness', 'byFamily', workspace],
    queryFn: () => api.completeness.byFamily({ workspace })
  });

/** The same, by category: each record counts in its categories and in those above them. */
export const completenessByCategoryQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['completeness', 'byCategory', workspace],
    queryFn: () => api.completeness.byCategory({ workspace })
  });
