import {
  LISTING_STATUSES,
  SIGNAL_KINDS,
  type ListingStatus
} from '@hyllahq/api-types/signalsContract';
import type { CatalogSearch } from './catalogSearch';

type SignalSearch = Pick<
  CatalogSearch,
  | 'signalChannel'
  | 'signalKind'
  | 'signalLocale'
  | 'signalStatuses'
  | 'signalMin'
  | 'signalMax'
  | 'signalSort'
>;

const numberOf = (value: unknown) => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
};

/** The signal part of the list's address; without a channel and kind there is none. */
export const parseSignalSearch = (search: Record<string, unknown>): SignalSearch => {
  const channel = search['signalChannel'];
  const kind = SIGNAL_KINDS.find(candidate => candidate === search['signalKind']);
  if (typeof channel !== 'string' || channel === '' || kind === undefined) return {};
  const statuses = (Array.isArray(search['signalStatuses']) ? search['signalStatuses'] : []).filter(
    (status): status is ListingStatus => LISTING_STATUSES.some(known => known === status)
  );
  const min = numberOf(search['signalMin']);
  const max = numberOf(search['signalMax']);
  const sort = search['signalSort'] === 'asc' || search['signalSort'] === 'desc';
  return {
    signalChannel: channel,
    signalKind: kind,
    ...(typeof search['signalLocale'] === 'string' ? { signalLocale: search['signalLocale'] } : {}),
    ...(statuses.length > 0 ? { signalStatuses: statuses } : {}),
    ...(min === undefined ? {} : { signalMin: min }),
    ...(max === undefined ? {} : { signalMax: max }),
    ...(sort ? { signalSort: search['signalSort'] as 'asc' | 'desc' } : {})
  };
};

/** What leaves the signal out of the list's address. */
export const NO_SIGNAL: Record<keyof SignalSearch, undefined> = {
  signalChannel: undefined,
  signalKind: undefined,
  signalLocale: undefined,
  signalStatuses: undefined,
  signalMin: undefined,
  signalMax: undefined,
  signalSort: undefined
};
