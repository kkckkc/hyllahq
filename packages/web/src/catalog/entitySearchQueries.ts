import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

export const PAGE_SIZE = 25;

export type EntitySearch = {
  entityTypeId: string;
  q: string;
  status?: EntityStatus;
  familyId?: string;
  /** A catalog code: only records in it */
  catalog?: string;
  outdatedLocale?: string;
  /** With the locale: scores the records for this channel */
  completenessChannel?: string;
  completenessLocale?: string;
  /** Only records that are not fully complete */
  incomplete?: boolean;
  /** The attribute columns to show, instead of the key attributes */
  attributeIds?: readonly string[];
  page: number;
};

export const entitySearchQuery = (
  workspace: string,
  {
    entityTypeId,
    q,
    status,
    familyId,
    catalog,
    outdatedLocale,
    completenessChannel,
    completenessLocale,
    incomplete,
    attributeIds,
    page
  }: EntitySearch
) =>
  queryOptions({
    queryKey: [
      'entities',
      'search',
      workspace,
      entityTypeId,
      q,
      status ?? null,
      familyId ?? null,
      catalog ?? null,
      outdatedLocale ?? null,
      completenessChannel ?? null,
      completenessLocale ?? null,
      incomplete ?? false,
      attributeIds ?? null,
      page
    ],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: entityTypeId,
        q: q === '' ? undefined : q,
        status,
        family_id: familyId,
        catalog,
        outdated_locale: outdatedLocale,
        completeness_channel: completenessChannel,
        completeness_locale: completenessLocale,
        completeness_max: incomplete ? 99 : undefined,
        attribute_ids: attributeIds?.join(','),
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE
      }),
    // Keeps the rows on screen while the next page or search loads
    placeholderData: keepPreviousData
  });
