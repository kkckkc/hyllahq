import type { CategoryCriteria } from '@hyllahq/api-types/categoriesContract';
import { isSearchable } from '@hyllahq/api-types/entitiesContract';

const isGiven = (filter: NonNullable<CategoryCriteria['attribute_filters']>[number]) =>
  (filter.values?.length ?? 0) > 0 || Boolean(filter.min) || Boolean(filter.max);

/** Completeness narrows only by a limit, for a channel and a locale, which is '' when it has none. */
const completenessOf = (rule: CategoryCriteria): Partial<CategoryCriteria> =>
  rule.completeness_channel !== undefined &&
  rule.completeness_locale !== undefined &&
  (rule.completeness_min !== undefined || rule.completeness_max !== undefined)
    ? {}
    : {
        completeness_channel: undefined,
        completeness_locale: undefined,
        completeness_min: undefined,
        completeness_max: undefined
      };

/** A signal narrows only by what fits its kind; how it sorts says nothing about what matches. */
const signalOf = (rule: CategoryCriteria): Partial<CategoryCriteria> => {
  const listing = rule.signal_kind === 'listing_status';
  const statuses = listing && rule.signal_statuses?.length ? rule.signal_statuses : undefined;
  const min = listing ? undefined : rule.signal_min;
  const max = listing ? undefined : rule.signal_max;
  const narrows =
    rule.signal_channel !== undefined &&
    rule.signal_kind !== undefined &&
    (statuses !== undefined || min !== undefined || max !== undefined);
  return {
    signal_channel: narrows ? rule.signal_channel : undefined,
    signal_kind: narrows ? rule.signal_kind : undefined,
    signal_locale: narrows ? rule.signal_locale : undefined,
    signal_statuses: narrows ? statuses : undefined,
    signal_min: narrows ? min : undefined,
    signal_max: narrows ? max : undefined,
    signal_sort: undefined
  };
};

/** Drops what is left empty, so that a rule holds only what narrows it. */
export const cleanRule = <C extends CategoryCriteria>(rule: C): C => ({
  ...rule,
  status: rule.status || undefined,
  family_ids: rule.family_ids?.length ? rule.family_ids : undefined,
  catalog: rule.catalog || undefined,
  // The locale only says where the attribute criteria look
  locale: rule.attribute_filters?.some(isGiven) ? rule.locale : undefined,
  ...completenessOf(rule),
  ...signalOf(rule),
  // A criterion that is still without values is not part of the rule yet
  attribute_filters: rule.attribute_filters?.some(isGiven)
    ? rule.attribute_filters.filter(isGiven)
    : undefined,
  q: rule.q && isSearchable(rule.q.trim()) ? rule.q.trim() : undefined
});
