import { describe, expect, it } from 'vitest';
import {
  chartScale,
  isValidRange,
  linePath,
  moveIndex,
  nearestIndex,
  rangeOfDays,
  type SignalPoint,
  stepPath,
  xTicks
} from './signalChartScale';

const area = { left: 0, top: 0, width: 100, height: 60 };
const from = '2026-03-01';
const to = '2026-03-11';
const points = (...values: SignalPoint['value'][]): SignalPoint[] =>
  values.map((value, index) => ({ date: `2026-03-0${index + 1}`, value }));

describe('chartScale', () => {
  it('spaces reports by date, so that a gap shows', () => {
    const { x } = chartScale('rating', points(4), from, to, area);
    expect([from, '2026-03-02', '2026-03-09', to].map(x)).toEqual([0, 10, 80, 100]);
  });

  it('puts the only day of a period in the middle', () => {
    expect(chartScale('rating', points(4), from, from, area).x(from)).toBe(50);
  });

  it('marks round values around the reports', () => {
    const { y, yTicks } = chartScale('rating', points(2.1, 4.6), from, to, area);
    expect(yTicks).toEqual([2, 3, 4, 5]);
    expect([y(2), y(5)]).toEqual([60, 0]);
  });

  it('leaves room around a value that did not change, within what the kind allows', () => {
    const middle = chartScale('content_score', points(50, 50), from, to, area);
    expect(middle.y(50)).toBeCloseTo(30);
    expect(chartScale('rating', points(5), from, to, area).yTicks.at(-1)).toBe(5);
    expect(chartScale('return_rate', points(0), from, to, area).yTicks[0]).toBe(0);
    expect(chartScale('review_count', points(0), from, to, area).yTicks).toEqual([0, 1, 2]);
  });

  it('keeps counts and ranks at whole numbers', () => {
    expect(chartScale('review_count', points(7, 8), from, to, area).yTicks).toEqual([7, 8]);
  });

  it('has the first search rank at the top', () => {
    const { y, yTicks } = chartScale('search_rank', points(1, 38), from, to, area);
    expect(yTicks).toEqual([1, 10, 20, 30, 40]);
    expect([y(1), y(40)]).toEqual([0, 60]);
  });

  it('gives every listing status a level of its own', () => {
    const { y, yTicks } = chartScale('listing_status', points('live'), from, to, area);
    expect(yTicks.map(y)).toEqual([0, 20, 40, 60]);
  });
});

describe('xTicks', () => {
  it('spreads dates over the period with both ends', () => {
    expect(xTicks(from, to, 3)).toEqual([from, '2026-03-06', to]);
  });

  it('marks no day twice in a short period', () => {
    expect(xTicks(from, '2026-03-02', 5)).toEqual([from, '2026-03-02']);
    expect(xTicks(from, from, 5)).toEqual([from]);
  });
});

describe('paths', () => {
  const positions = [
    { x: 0, y: 5 },
    { x: 10, y: 8 }
  ];

  it('go straight between numbers and in steps between statuses', () => {
    expect(linePath(positions)).toBe('M0,5L10,8');
    expect(stepPath(positions)).toBe('M0,5H10V8');
  });
});

describe('picking a report', () => {
  it('takes the closest one', () => {
    expect(nearestIndex([0, 10, 50], 28)).toBe(1);
    expect(nearestIndex([0, 10, 50], 31)).toBe(2);
    expect(nearestIndex([20], 90)).toBe(0);
  });

  it('moves with the keyboard and stops at the ends', () => {
    expect(moveIndex('ArrowLeft', 5, 30)).toBe(4);
    expect(moveIndex('ArrowLeft', 0, 30)).toBe(0);
    expect(moveIndex('ArrowRight', 29, 30)).toBe(29);
    expect(moveIndex('PageDown', 15, 30)).toBe(5);
    expect(moveIndex('PageUp', 25, 30)).toBe(29);
    expect(moveIndex('Home', 5, 30)).toBe(0);
    expect(moveIndex('End', 5, 30)).toBe(29);
    expect(moveIndex('Tab', 5, 30)).toBeNull();
  });
});

describe('date range', () => {
  it('reaches back over months and years', () => {
    expect(rangeOfDays(30, '2026-01-15')).toEqual({ from: '2025-12-16', to: '2026-01-15' });
  });

  it('needs both dates, in order', () => {
    expect(isValidRange({ from, to })).toBe(true);
    expect(isValidRange({ from, to: from })).toBe(true);
    expect(isValidRange({ from: to, to: from })).toBe(false);
    expect(isValidRange({ from: '', to })).toBe(false);
    expect(isValidRange({ from, to: '' })).toBe(false);
    expect(isValidRange({ from: '0202-03-01', to })).toBe(false);
  });
});
