import {
  LISTING_STATUSES,
  type ListingStatus,
  type SignalKind,
  type SignalSeries
} from '@hyllahq/api-types/signalsContract';

export type SignalPoint = SignalSeries['series'][number];
type SignalValue = SignalPoint['value'];

/** The part of the drawing that holds the line, in pixels. */
export type PlotArea = { left: number; top: number; width: number; height: number };

type NumericKind = Exclude<SignalKind, 'listing_status'>;

/**
 * The values a kind can have, the smallest step between ticks that still reads as different
 * values, and how much room to leave around a value that never changed.
 */
const AXES: Record<NumericKind, { min: number; max: number; minStep: number; room: number }> = {
  rating: { min: 0, max: 5, minStep: 0.1, room: 0.5 },
  review_count: { min: 0, max: Number.POSITIVE_INFINITY, minStep: 1, room: 2 },
  search_rank: { min: 1, max: Number.POSITIVE_INFINITY, minStep: 1, room: 2 },
  return_rate: { min: 0, max: 1, minStep: 0.001, room: 0.02 },
  content_score: { min: 0, max: 100, minStep: 0.1, room: 5 }
};

const DAY_MS = 86_400_000;
const Y_INTERVALS = 4;
const PAGE_STEP = 10;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const dayOf = (number: number) => new Date(number * DAY_MS).toISOString().slice(0, 10);

/** Takes away what floating point adds, as in 0.1 * 3. */
const clean = (value: number) => Number(value.toFixed(6));

/** The nearest 1, 2 or 5 times a power of ten that is not smaller. */
const roundStep = (size: number) => {
  const power = 10 ** Math.floor(Math.log10(size));
  const factor = [1, 2, 5].find(candidate => candidate * power >= size * (1 - 1e-9)) ?? 10;
  return factor * power;
};

/** Where the value axis starts and ends, and the round values marked on it, lowest first. */
const numericAxis = (kind: NumericKind, values: readonly number[]) => {
  const { min, max, minStep, room } = AXES[kind];
  const flat = Math.min(...values) === Math.max(...values);
  const low = Math.max(min, Math.min(...values) - (flat ? room : 0));
  const high = Math.min(max, Math.max(...values) + (flat ? room : 0));
  const step = Math.max(minStep, roundStep((high - low) / Y_INTERVALS));
  const first = Math.floor(clean(low / step));
  const last = Math.ceil(clean(high / step));
  const ticks = Array.from({ length: last - first + 1 }, (_, index) =>
    clean(Math.min(max, Math.max(min, (first + index) * step)))
  );
  return { low: ticks[0]!, high: ticks.at(-1)!, ticks: [...new Set(ticks)] };
};

/**
 * Where dates and values go in the plot. Days are spaced by date across the whole period, so a
 * missing report shows as a gap. The better search rank, a lower number, is at the top.
 */
export const chartScale = (
  kind: SignalKind,
  points: readonly SignalPoint[],
  from: string,
  to: string,
  area: PlotArea
) => {
  const start = dayNumber(from);
  const days = dayNumber(to) - start;
  const x = (date: string) =>
    area.left + (days === 0 ? area.width / 2 : ((dayNumber(date) - start) / days) * area.width);

  if (kind === 'listing_status') {
    const y = (value: SignalValue) =>
      area.top +
      (LISTING_STATUSES.indexOf(value as ListingStatus) / (LISTING_STATUSES.length - 1)) *
        area.height;
    return { area, x, y, yTicks: [...LISTING_STATUSES] as SignalValue[] };
  }
  const { low, high, ticks } = numericAxis(
    kind,
    points.map(point => point.value as number)
  );
  const y = (value: SignalValue) => {
    const share = ((value as number) - low) / (high - low);
    return area.top + (kind === 'search_rank' ? share : 1 - share) * area.height;
  };
  return { area, x, y, yTicks: ticks as SignalValue[] };
};

/** At most `count` dates spread evenly over the period, both ends included. */
export const xTicks = (from: string, to: string, count: number) => {
  const start = dayNumber(from);
  const days = dayNumber(to) - start;
  const intervals = Math.min(days, Math.max(count, 2) - 1);
  if (intervals === 0) return [from];
  return Array.from({ length: intervals + 1 }, (_, index) =>
    dayOf(start + Math.round((index * days) / intervals))
  );
};

type Position = { x: number; y: number };

export const linePath = (positions: readonly Position[]) =>
  positions.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x},${y}`).join('');

/** A line that stays at a value until the next report. */
export const stepPath = (positions: readonly Position[]) =>
  positions.map(({ x, y }, index) => (index === 0 ? `M${x},${y}` : `H${x}V${y}`)).join('');

/** The position closest to `x`. */
export const nearestIndex = (positions: readonly number[], x: number) =>
  positions.reduce(
    (best, position, index) =>
      Math.abs(position - x) < Math.abs(positions[best]! - x) ? index : best,
    0
  );

/** The report a key moves to, or null for a key that does not move. */
export const moveIndex = (key: string, index: number, count: number) => {
  const last = count - 1;
  const within = (target: number) => Math.min(last, Math.max(0, target));
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return within(index - 1);
    case 'ArrowRight':
    case 'ArrowUp':
      return within(index + 1);
    case 'PageDown':
      return within(index - PAGE_STEP);
    case 'PageUp':
      return within(index + PAGE_STEP);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
};

export type DateRange = { from: string; to: string };

/** The period that ends on a day and reaches this many days back, as the summary counts them. */
export const rangeOfDays = (days: number, to: string): DateRange => ({
  from: dayOf(dayNumber(to) - days),
  to
});

/** Whether both dates are set and in order. A year still being typed, as in 0202, is not a date. */
export const isValidRange = ({ from, to }: DateRange) => from >= '1970-01-01' && from <= to;
