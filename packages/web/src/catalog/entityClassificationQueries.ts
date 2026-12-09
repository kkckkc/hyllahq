import { queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

/** The categories the record is assigned to, across all trees. */
export const entityCategoriesQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'categories', WORKSPACE, entityId],
    queryFn: () => api.classification.list({ workspace: WORKSPACE, id: entityId })
  });

/** The catalogs the record is in; a variant is in those of its root. */
export const entityCatalogsQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'catalogs', WORKSPACE, entityId],
    queryFn: () => api.assortment.list({ workspace: WORKSPACE, id: entityId })
  });

/** The relations of the record, seen from the record. */
export const entityRelationsQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'relations', WORKSPACE, entityId],
    queryFn: () => api.relations.listForEntity({ workspace: WORKSPACE, id: entityId })
  });

/** The identifiers the record has in other systems. */
export const entityIdentifiersQuery = (entityId: string) =>
  queryOptions({
    queryKey: ['entities', 'identifiers', WORKSPACE, entityId],
    queryFn: () => api.externalIdentifiers.list({ workspace: WORKSPACE, id: entityId })
  });
