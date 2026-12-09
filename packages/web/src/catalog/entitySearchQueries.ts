import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { WORKSPACE } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';

export const PAGE_SIZE = 25;

export type EntitySearch = {
  entityTypeId: string;
  q: string;
  status?: EntityStatus;
  /** A catalog code: only records in it */
  catalog?: string;
  outdatedLocale?: string;
  page: number;
};

export const entitySearchQuery = ({
  entityTypeId,
  q,
  status,
  catalog,
  outdatedLocale,
  page
}: EntitySearch) =>
  queryOptions({
    queryKey: [
      'entities',
      'search',
      WORKSPACE,
      entityTypeId,
      q,
      status ?? null,
      catalog ?? null,
      outdatedLocale ?? null,
      page
    ],
    queryFn: () =>
      api.entities.search({
        workspace: WORKSPACE,
        entity_type_id: entityTypeId,
        q: q === '' ? undefined : q,
        status,
        catalog,
        outdated_locale: outdatedLocale,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE
      }),
    // Keeps the rows on screen while the next page or search loads
    placeholderData: keepPreviousData
  });
