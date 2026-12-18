import type { EntityMatchFilter } from './entitiesDatabase';

/** The filter's signal when it names one, with the parts that narrow or order by its value. */
export const signalSearchOf = (filter: EntityMatchFilter) => {
  const { signal_channel: channel, signal_kind: kind } = filter;
  if (channel === undefined || kind === undefined) return null;
  const statuses = kind === 'listing_status' ? filter.signal_statuses : undefined;
  const numeric = kind !== 'listing_status';
  const min = numeric ? filter.signal_min : undefined;
  const max = numeric ? filter.signal_max : undefined;
  return {
    channel,
    kind,
    locale: filter.signal_locale,
    reach: filter.signal_reach,
    statuses,
    min,
    max,
    narrows: statuses !== undefined || min !== undefined || max !== undefined,
    // A listing status has no order to sort by
    sort: numeric ? filter.signal_sort : undefined
  };
};

export type SignalSearch = NonNullable<ReturnType<typeof signalSearchOf>>;
