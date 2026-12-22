import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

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

/** How complete every visible record of the record's variant tree is, by channel and locale. */
export const treeCompletenessQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['completeness', 'tree', workspace, entityId],
    queryFn: () => api.completeness.forTree({ workspace, id: entityId })
  });
