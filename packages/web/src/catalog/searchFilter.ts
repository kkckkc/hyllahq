import type { EntitySearchFilterInput } from '@hyllahq/api-types/entitiesContract';
import { isSearchable } from '@hyllahq/api-types/recordBasics';
import type { CatalogSearch } from './CatalogPage';

const withoutUnset = <T extends object>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

/** The filter without a search text that is too short to be searched for. */
const searchableFilter = ({ q, ...filter }: EntitySearchFilterInput): EntitySearchFilterInput =>
  q !== undefined && isSearchable(q) ? { q, ...filter } : filter;

/** The API's filter for what the list's URL narrows it to; a saved view keeps the same. */
export const filterOf = (search: CatalogSearch): EntitySearchFilterInput =>
  searchableFilter(
    withoutUnset({
      q: search.q,
      status: search.status,
      family_ids: search.families,
      catalog: search.catalog,
      category_ids: search.categories,
      uncategorized_tree: search.uncategorized,
      channel: search.channel,
      locale: search.locale,
      attribute_filters: search.attributes,
      outdated_locale: search.outdated,
      completeness_channel: search.completenessChannel,
      completeness_locale: search.completenessLocale,
      completeness_max: search.incomplete ? 99 : undefined,
      completeness_min: search.completenessMin,
      readiness: search.readiness,
      readiness_channel: search.readinessChannel,
      readiness_locale: search.readinessLocale,
      signal_channel: search.signalChannel,
      signal_kind: search.signalKind,
      signal_locale: search.signalLocale,
      signal_statuses: search.signalStatuses,
      signal_min: search.signalMin,
      signal_max: search.signalMax,
      signal_sort: search.signalSort
    })
  );

/** The list's URL for a saved filter and columns. */
export const searchOf = (
  filter: EntitySearchFilterInput,
  columns: string[] | null
): CatalogSearch =>
  withoutUnset({
    q: filter.q,
    status: filter.status,
    families: filter.family_ids,
    catalog: filter.catalog,
    categories: filter.category_ids,
    uncategorized: filter.uncategorized_tree,
    channel: filter.channel,
    locale: filter.locale,
    attributes: filter.attribute_filters,
    outdated: filter.outdated_locale,
    completenessChannel: filter.completeness_channel,
    completenessLocale: filter.completeness_locale,
    incomplete: filter.completeness_max === undefined ? undefined : true,
    completenessMin: filter.completeness_min,
    readiness: filter.readiness,
    readinessChannel: filter.readiness_channel,
    readinessLocale: filter.readiness_locale,
    signalChannel: filter.signal_channel,
    signalKind: filter.signal_kind,
    signalLocale: filter.signal_locale,
    signalStatuses: filter.signal_statuses,
    signalMin: filter.signal_min,
    signalMax: filter.signal_max,
    signalSort: filter.signal_sort,
    columns: columns ?? undefined
  });
