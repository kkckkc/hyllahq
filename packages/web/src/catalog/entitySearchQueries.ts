import type { ArchiveState, EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const PAGE_SIZE = 25;

/** The filter of a list, which can also narrow archived records by their state of deletion. */
export type ListFilter = EntitySearchFilterInput & {
  archive_state?: ArchiveState;
  /** Conditions as JSON, instead of the filters */
  record_filter?: string;
};

export type EntitySearch = {
  entityTypeId: string;
  /** What the list is narrowed to */
  filter: ListFilter;
  /** The attribute columns to show, instead of the key attributes */
  attributeIds?: readonly string[];
  page: number;
};

export const entitySearchQuery = (
  workspace: string,
  { entityTypeId, filter, attributeIds, page }: EntitySearch
) =>
  queryOptions({
    queryKey: ['entities', 'search', workspace, entityTypeId, filter, attributeIds ?? null, page],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: entityTypeId,
        ...filter,
        attribute_ids: attributeIds?.join(','),
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE
      }),
    // Keeps the rows on screen while the next page or search loads
    placeholderData: keepPreviousData
  });

/** How many records of the search have each value of one facet. */
export const entityFacetQuery = (
  workspace: string,
  entityTypeId: string,
  filter: ListFilter,
  facetId: string
) =>
  queryOptions({
    queryKey: ['entities', 'search', workspace, 'facet', entityTypeId, filter, facetId],
    queryFn: () =>
      api.entities.facets({
        workspace,
        entity_type_id: entityTypeId,
        ...filter,
        facet_ids: facetId
      }),
    select: result => result.facets[facetId] ?? [],
    placeholderData: keepPreviousData
  });
