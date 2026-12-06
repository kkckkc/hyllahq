import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const entityTypesQuery = queryOptions({
  queryKey: ['entityTypes', WORKSPACE],
  queryFn: () => api.entityTypes.list({ workspace: WORKSPACE })
});

export const familiesQuery = (entityTypeId: string) =>
  queryOptions({
    queryKey: ['families', WORKSPACE, entityTypeId],
    queryFn: () => api.families.list({ workspace: WORKSPACE, entity_type_id: entityTypeId })
  });
