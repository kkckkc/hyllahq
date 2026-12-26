import {
  type EntitySearchFilterInput,
  entitySearchFilterSchema,
  type ListOptions
} from '@hyllahq/api-types/entitiesContract';
import { isSearchable } from '@hyllahq/api-types/recordBasics';
import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import {
  fromFlatFilter,
  listOptionsOf,
  type RecordSearch,
  sameFilter,
  toFlatFilter
} from '@hyllahq/api-types/recordFilterConversion';
import { type CatalogSearch, validateCatalogSearch, withoutPanelFilters } from './catalogSearch';
import type { ListFilter } from './entitySearchQueries';

const withoutUnset = <T extends object>(values: T) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T;

/** The filter without a search text that is too short to be searched for. */
export const searchableFilter = ({ match, conditions }: RecordFilter): RecordFilter => ({
  match,
  conditions: conditions.filter(one => one.field !== 'text' || isSearchable(one.text))
});

/** The parameters of the panel in the form of the API from before there were conditions. */
const flatOf = (search: CatalogSearch): EntitySearchFilterInput =>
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
  });

const searchOfFlat = (filter: EntitySearchFilterInput): CatalogSearch =>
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
    signalSort: filter.signal_sort
  });

/** What the list is narrowed to, and what it shows and sorts by; a saved view keeps the same. */
export const recordSearchOf = (search: CatalogSearch): RecordSearch => {
  const flat = flatOf(search);
  return {
    record_filter: searchableFilter(search.filter ?? fromFlatFilter(flat).record_filter),
    list_options: listOptionsOf(flat)
  };
};

/** The search as the parameters of the API. */
export const requestOf = (search: CatalogSearch): ListFilter => {
  const { record_filter, list_options } = recordSearchOf(search);
  return {
    ...list_options,
    ...(record_filter.conditions.length === 0
      ? {}
      : { record_filter: JSON.stringify(record_filter) }),
    ...(search.archive === undefined ? {} : { archive_state: search.archive })
  };
};

const sorted = (options: ListOptions) =>
  JSON.stringify(Object.entries(options).sort(([a], [b]) => a.localeCompare(b)));

/** Whether two lists are narrowed to, show and sort by the same. */
export const sameRecordSearch = (a: RecordSearch, b: RecordSearch) =>
  sameFilter(a.record_filter, b.record_filter) && sorted(a.list_options) === sorted(b.list_options);

/** Whether each filter has a place of its own in the panel, so that changing one keeps the rest. */
const fitsPanel = ({ attributes = [], categories, uncategorized }: CatalogSearch) =>
  new Set(attributes.map(one => one.attribute_id)).size === attributes.length &&
  (categories === undefined || uncategorized === undefined);

/** The search in the parameters of the filter panel, or null when that cannot show all of it. */
export const panelSearchOf = (wanted: RecordSearch): CatalogSearch | null => {
  const given = toFlatFilter(wanted);
  const flat = given && entitySearchFilterSchema.safeParse(given).data;
  if (!flat) return null;
  // Whatever the URL cannot hold, such as an identifier, is missing when it is read back
  const search = validateCatalogSearch(searchOfFlat(flat));
  return fitsPanel(search) && sameRecordSearch(recordSearchOf(search), wanted) ? search : null;
};

/** The list's URL for a saved filter: in the panel when that can show it, else as conditions. */
export const searchOf = ({ record_filter, list_options }: RecordSearch): CatalogSearch => {
  const wanted = { record_filter: searchableFilter(record_filter), list_options };
  return (
    panelSearchOf(wanted) ?? {
      ...withoutPanelFilters(searchOfFlat(list_options)),
      filter: wanted.record_filter
    }
  );
};

/** The same list with its filters as conditions. */
export const editorSearchOf = (search: CatalogSearch): CatalogSearch => ({
  ...withoutPanelFilters(search),
  filter: recordSearchOf(search).record_filter
});

/** The search as it is shown: an older link can hold more than the panel has places for. */
export const shownSearch = (search: CatalogSearch): CatalogSearch =>
  search.filter === undefined && !fitsPanel(search) ? editorSearchOf(search) : search;

/**
 * The same list back in the filter panel, or null when that cannot show the conditions. It can show
 * more than before, such as completeness that is asked about, but never matches other records.
 */
export const backToPanel = (search: CatalogSearch): CatalogSearch | null => {
  const { record_filter, list_options } = recordSearchOf(search);
  const flat = toFlatFilter({ record_filter });
  const { locale: _, ...others } = list_options;
  const implied = flat === null ? {} : fromFlatFilter(flat).list_options;
  const panel =
    panelSearchOf({ record_filter, list_options }) ??
    panelSearchOf({ record_filter, list_options: { ...others, ...implied } });
  if (panel === null) return null;
  const { filter: _filter, page: _page, ...rest } = search;
  return { ...withoutPanelFilters(rest), ...panel };
};
