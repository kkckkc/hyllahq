import type { SignalKind } from '@hyllahq/api-types/signalsContract';
import type { EntityMatchFilter } from './entitiesDatabase';

/** The signal the search shows and orders by, when it names one. */
export const signalSearchOf = (filter: EntityMatchFilter) => {
  const { signal_channel: channel, signal_kind: kind } = filter;
  if (channel === undefined || kind === undefined) return null;
  return {
    channel,
    kind,
    locale: filter.signal_locale,
    // A listing status has no order to sort by
    sort: kind === 'listing_status' ? undefined : filter.signal_sort
  };
};

/** Which signal is looked at. */
export type SignalSearch = { channel: string; kind: SignalKind; locale?: string | undefined };
