import {
  isHigherWorse,
  type ListingStatus,
  type SignalKind,
  type SignalSeries
} from '@hyllahq/api-types/signalsContract';
import { format, t } from '../i18n/i18n';
import type { CatalogSearch } from './catalogSearch';

type SignalValue = number | ListingStatus;

export const kindLabel = (kind: SignalKind) => {
  switch (kind) {
    case 'listing_status':
      return t('signals.kindListingStatus');
    case 'rating':
      return t('signals.kindRating');
    case 'review_count':
      return t('signals.kindReviewCount');
    case 'search_rank':
      return t('signals.kindSearchRank');
    case 'return_rate':
      return t('signals.kindReturnRate');
    case 'content_score':
      return t('signals.kindContentScore');
  }
};

export const statusLabel = (status: ListingStatus) => {
  switch (status) {
    case 'live':
      return t('signals.statusLive');
    case 'inactive':
      return t('signals.statusInactive');
    case 'suppressed':
      return t('signals.statusSuppressed');
    case 'missing':
      return t('signals.statusMissing');
  }
};

/** A value as people read it: a rating with a decimal, a return rate as a percentage. */
export const formatSignal = (kind: SignalKind, value: SignalValue) => {
  if (typeof value === 'string') return statusLabel(value);
  switch (kind) {
    case 'rating':
      return format().number(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    case 'return_rate':
      return format().number(value, { style: 'percent', maximumFractionDigits: 1 });
    case 'search_rank':
      return `#${format().number(value)}`;
    default:
      return format().number(value, { maximumFractionDigits: 1 });
  }
};

/** Says in words what a trend shows: how many reports, over which days and the latest. */
export const trendLabel = (kind: SignalKind, points: SignalSeries['series']) => {
  const latest = points.at(-1)!;
  return t('signals.trendLabel', {
    kind: kindLabel(kind),
    count: points.length,
    from: format().date(points[0]!.date),
    to: format().date(latest.date),
    latest: formatSignal(kind, latest.value)
  });
};

/** How much a numeric value moved, and whether that is for the better. */
export const signalChange = (
  kind: SignalKind,
  latest: SignalValue,
  previous: SignalValue | null
) => {
  if (previous === null || typeof latest === 'string' || typeof previous === 'string') return null;
  const delta = latest - previous;
  if (delta === 0) return { delta, better: null };
  return { delta, better: isHigherWorse(kind) ? delta < 0 : delta > 0 };
};

/** The change as text: `+0.3`, `−2` or `+1.2 pp` for a share. */
export const formatChange = (kind: SignalKind, delta: number) => {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const size = Math.abs(delta);
  if (kind === 'return_rate') {
    return `${sign}${format().number(size * 100, { maximumFractionDigits: 1 })} pp`;
  }
  if (kind === 'rating') {
    return `${sign}${format().number(size, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
  }
  return `${sign}${format().number(size, { maximumFractionDigits: 1 })}`;
};

/** What the list's signal filter says, for the chip that takes it away. */
export const signalChipLabel = (
  search: Pick<
    CatalogSearch,
    'signalKind' | 'signalStatuses' | 'signalMin' | 'signalMax' | 'signalSort'
  >,
  channel: string
) => {
  const kind = search.signalKind!;
  const label = kindLabel(kind);
  if (search.signalStatuses !== undefined) {
    return t('signals.chipStatuses', {
      channel,
      kind: label,
      statuses: format().list(search.signalStatuses.map(statusLabel))
    });
  }
  const bounds = [
    search.signalMin === undefined
      ? ''
      : t('signals.rangeFrom', { min: formatSignal(kind, search.signalMin) }),
    search.signalMax === undefined
      ? ''
      : t('signals.rangeTo', { max: formatSignal(kind, search.signalMax) })
  ].filter(Boolean);
  if (bounds.length > 0) {
    return t('signals.chipRange', { channel, kind: label, range: bounds.join(' ') });
  }
  return search.signalSort === undefined
    ? t('signals.chip', { channel, kind: label })
    : t('signals.chipSorted', { channel, kind: label });
};
