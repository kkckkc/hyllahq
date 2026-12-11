import { queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

/** The categories the record is assigned to, across all trees. */
export const entityCategoriesQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'categories', workspace, entityId],
    queryFn: () => api.classification.list({ workspace, id: entityId })
  });

/** The catalogs the record is in; a variant is in those of its root. */
export const entityCatalogsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'catalogs', workspace, entityId],
    queryFn: () => api.assortment.list({ workspace, id: entityId })
  });

/** The relations of the record, seen from the record. */
export const entityRelationsQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'relations', workspace, entityId],
    queryFn: () => api.relations.listForEntity({ workspace, id: entityId })
  });

/** The identifiers the record has in other systems. */
export const entityIdentifiersQuery = (workspace: string, entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'identifiers', workspace, entityId],
    queryFn: () => api.externalIdentifiers.list({ workspace, id: entityId })
  });
